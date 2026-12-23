/**
 * shareLinks.js — what a link to a shared document opens, without an account (S9).
 *
 *   GET    /link                the document, text included
 *   GET    /link/status         has it changed, and does the link still work?
 *   GET    /link/comments       the comments on it
 *   POST   /link/comments       add one, or a reply
 *   PATCH  /link/comments/:cid  resolve a thread, or open it again
 *   DELETE /link/comments/:cid  delete one that was written through this link
 *
 * The secret in a link stands after the "#", which a browser never sends. What
 * arrives here is a token made from it, in the Authorization header so that it
 * stays out of addresses and logs. It shows that somebody has the link, and
 * says nothing about the key that opens the text.
 *
 * The owner makes and ends links in shares.js.
 */
import { createHash } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { commentRoutes, refuse } from './shares.js';

const ABOUT = {
  id: true, ownerId: true, keyVersion: true, rekeyNeeded: true, revision: true, commentRevision: true, updatedAt: true,
};

/** One answer for a wrong link, an old one and a deleted one. */
const ended = (reply) => refuse(reply, 404, 'link_ended', 'This link does not work any more. Ask the person who sent it for a new one.');

const works = (link) => ({ links: { some: { id: link.id, expiresAt: { gt: new Date() } } } });

const documentOf = (link, more = {}) =>
  prisma.sharedDocument.findFirst({ where: { id: link.shareId, ...works(link) }, select: { ...ABOUT, ...more } });

export default async function shareLinkRoutes(app) {
  app.decorateRequest('link', null);
  app.addHook('preHandler', async (request, reply) => {
    const [, token] = /^Link ([A-Za-z0-9+/=]{44})$/.exec(request.headers.authorization ?? '') ?? [];
    const tokenHash = token && createHash('sha256').update(token).digest('base64');
    request.link = token ? await prisma.shareLink.findUnique({ where: { tokenHash } }) : null;
    return request.link ? undefined : ended(reply);
  });
  // Even encrypted, a copy has no business staying in somebody's browser cache.
  app.addHook('onSend', async (request, reply) => { reply.header('cache-control', 'no-store'); });

  app.get('/link', async (request, reply) => {
    const { link } = request;
    const share = await documentOf(link, { titleIv: true, title: true, textIv: true, text: true, owner: { select: { name: true } } });
    if (!share) return ended(reply);
    return {
      share: {
        owner: share.owner,
        name: { iv: link.nameIv, ciphertext: link.name },
        expiresAt: link.expiresAt,
        wrappedKey: link.wrappedKey,
        keyVersion: share.keyVersion,
        revision: share.revision,
        commentRevision: share.commentRevision,
        updatedAt: share.updatedAt,
        title: { iv: share.titleIv, ciphertext: share.title },
        text: { iv: share.textIv, ciphertext: Buffer.from(share.text).toString('base64') },
      },
    };
  });

  app.get('/link/status', async (request, reply) => {
    const share = await documentOf(request.link);
    if (!share) return ended(reply);
    const { revision, commentRevision, keyVersion } = share;
    return { revision, commentRevision, keyVersion };
  });

  commentRoutes(app, '/link/comments', ({ link }) => ({
    shareId: link.shareId,
    canRead: works(link),
    writes: { linkId: link.id },
    mayDelete: [{ linkId: link.id }],
    access: async () => { const share = await documentOf(link); return share && { share, role: 'VIEW' }; },
    notFound: ended,
  }));
}
