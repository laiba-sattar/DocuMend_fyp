/**
 * shares.js — sharing a document with another account (S9).
 *
 *   GET    /sharing/key             this account's key pair (the private half is sealed)
 *   POST   /sharing/key             store it, once per account
 *   PATCH  /sharing/key             may others find this account by email?
 *   POST   /sharing/lookup          the public key behind an email address
 *
 *   POST   /shares                  share a document with its first person
 *   GET    /shares/mine             what this account shares, and with whom
 *   GET    /shares/with-me          what others share with this account
 *   GET    /shares/:id              one shared copy, text included
 *   GET    /shares/:id/status       has it changed, and is it still shared?
 *   PUT    /shares/:id              save a change (the owner, or someone who may edit)
 *   POST   /shares/:id/rekey        replace the document's key (owner)
 *   DELETE /shares/:id              stop sharing with everyone (owner); ?comments=delete when it has comments
 *   PUT    /shares/:id/people       add a person (owner)
 *   PATCH  /shares/:id/people/:pid  change what they may do (owner)
 *   DELETE /shares/:id/people/:pid  remove them, or leave
 *
 *   GET    /shares/:id/comments       the comments on it, for everyone who can read it
 *   POST   /shares/:id/comments       add one, or a reply (everyone who can read it)
 *   PATCH  /shares/:id/comments/:cid  resolve a thread, or open it again
 *   DELETE /shares/:id/comments/:cid  delete one (its writer, or the owner)
 *
 * The same rule as vault.js: titles, texts and comments arrive already encrypted, and
 * every key arrives locked for one person. Each body is checked strictly, so a
 * request carrying any other field, such as readable text, is refused.
 *
 * A save says which revision and which key it was made with, and the check
 * happens inside the write itself. Two people saving at once can never both
 * succeed, and someone removed a moment ago can no longer write.
 */
import { createPublicKey } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireUser } from '../lib/guards.js';

const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_BODY_BYTES = 8 * 1024 * 1024; // the same text in base64, with room for the keys
const MAX_PEOPLE = 20;
const MAX_SHARED_DOCUMENTS = 50;
const MAX_COMMENTS = 300; // on one document, replies included
const MAX_COMMENT_BYTES = 8 * 1024;
// A new key comes with the text and every comment, sealed again.
const MAX_REKEY_BYTES = MAX_BODY_BYTES + MAX_COMMENTS * MAX_COMMENT_BYTES * 1.5;
const REKEY_TIMEOUT_MS = 30 * 1000; // Prisma's own 5 seconds is short for that much

const LOOKUPS = 30;
const LOOKUP_WINDOW_MS = 10 * 60 * 1000;

/* ---------------------------------------------------------------------------
   What a request may look like
   ------------------------------------------------------------------------- */

/** Real base64 holding between `min` and `max` bytes. */
const base64 = (min, max) => z.string().min(1).max(Math.ceil(max / 3) * 4).refine((value) => {
  if (value.length % 4) return false;
  const padding = value.endsWith('==') ? 2 : Number(value.endsWith('='));
  const size = (value.length / 4) * 3 - padding;
  // Buffer skips anything that is not base64, so a wrong size gives it away.
  return size >= min && size <= max && Buffer.from(value, 'base64').length === size;
}, 'Something in that request is not in the expected shape.');

const iv = base64(12, 12);
const sealed = (max) => z.object({ iv, ciphertext: base64(16, max) }).strict();
const wrappedKey = base64(256, 512); // RSA-OAEP output
const ownerKey = base64(60, 60); // the owner's copy, sealed with their vault key: iv + key + tag
const permission = z.enum(['VIEW', 'EDIT']);
const version = z.number().int().min(1).max(1_000_000_000);
const email = z.string().trim().toLowerCase().email('That email address does not look right.').max(200);
const title = sealed(8 * 1024);
const text = sealed(MAX_TEXT_BYTES + 16);
const comment = sealed(MAX_COMMENT_BYTES + 16);
const commentId = z.string().regex(/^[A-Za-z0-9_-]{16,40}$/);

const keyBody = z.object({
  publicKey: base64(256, 1024),
  privateIv: iv,
  privateKey: base64(512, 4096),
  discoverable: z.boolean().default(false),
}).strict();
const discoverableBody = z.object({ discoverable: z.boolean() }).strict();
const lookupBody = z.object({ email }).strict();
const person = z.object({ email, permission, wrappedKey }).strict();
const createBody = z.object({
  docId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  ownerKey,
  title,
  text,
  person,
}).strict();
const saveBody = z.object({
  expectedRevision: version,
  keyVersion: version,
  title: title.optional(),
  text,
}).strict();
const rekeyBody = z.object({
  expectedRevision: version,
  keyVersion: version,
  ownerKey,
  title,
  text,
  people: z.array(z.object({ id: z.string().max(40), wrappedKey }).strict()).max(MAX_PEOPLE),
  // null for one the owner's browser could not open: it stays as it is.
  comments: z.array(z.object({ id: commentId, body: comment.nullable() }).strict()).max(MAX_COMMENTS).optional(),
}).strict();
const personBody = person.extend({ keyVersion: version }).strict();
const permissionBody = z.object({ permission }).strict();
const commentBody = z.object({ id: commentId, parentId: commentId.optional(), keyVersion: version, body: comment }).strict();
const resolveBody = z.object({ resolved: z.boolean() }).strict();

/* ---------------------------------------------------------------------------
   Helpers
   ------------------------------------------------------------------------- */

const refuse = (reply, code, error, message, extra = {}) => reply.code(code).send({ error, message, ...extra });
const notFound = (reply) => refuse(reply, 404, 'not_shared', 'This document is not shared with you any more.');

/** The checked body, or null after a 400 was sent. */
function readBody(schema, request, reply) {
  const parsed = schema.safeParse(request.body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (issue?.code === 'unrecognized_keys') {
    refuse(reply, 400, 'content_not_allowed', `DocuMend's server only takes encrypted text here, so "${issue.keys[0]}" was refused.`);
  } else if (issue?.code === 'too_big' && issue.path[0] === 'text') {
    refuse(reply, 413, 'too_big', 'This document is too large to share (5 MB at most).');
  } else if (issue?.code === 'too_big' && issue.path[0] === 'body') {
    refuse(reply, 413, 'too_long', 'This comment is too long.');
  } else {
    refuse(reply, 400, 'invalid', issue?.message ?? 'Check the fields.');
  }
  return null;
}

/** Only a real RSA key of a safe size is worth handing to somebody else. */
function isRsaKey(publicKey) {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048;
  } catch {
    return false;
  }
}

const lookups = new Map(); // account id -> { count, until }

/** Trying address after address would show who uses DocuMend, so the tries are counted. */
function mayLookUp(accountId) {
  const now = Date.now();
  for (const [id, entry] of lookups) if (entry.until <= now) lookups.delete(id);
  const entry = lookups.get(accountId) ?? { count: 0, until: now + LOOKUP_WINDOW_MS };
  entry.count += 1;
  lookups.set(accountId, entry);
  return entry.count <= LOOKUPS;
}

/**
 * The account behind an address, if it agreed to be found. One answer for "no
 * such account" and "turned off", so asking does not tell the two apart.
 */
async function findReceiver(request, reply, address) {
  if (!mayLookUp(request.account.id)) {
    refuse(reply, 429, 'slow_down', 'That is a lot of addresses. Wait ten minutes and try again.');
    return null;
  }
  if (address === request.account.email) {
    refuse(reply, 400, 'yourself', 'That is your own address. Your documents already follow your account.');
    return null;
  }
  const user = await prisma.user.findUnique({ where: { email: address }, include: { shareKey: true } });
  if (!user?.shareKey?.discoverable) {
    refuse(reply, 404, 'no_receiver', 'Nobody with that address can receive documents yet. Ask them to turn on “Receive shared documents” in their DocuMend settings.');
    return null;
  }
  return user;
}

const isDuplicate = (error) => error?.code === 'P2002';
const bytes = (base64Text) => Buffer.from(base64Text, 'base64');

/** Everything about a shared copy except its text, which can be megabytes. */
const ABOUT = {
  id: true, docId: true, ownerId: true, ownerKey: true, keyVersion: true, rekeyNeeded: true,
  titleIv: true, title: true, revision: true, commentRevision: true, updatedById: true, createdAt: true, updatedAt: true,
};

/** What this account may do with a shared copy: 'OWNER', 'EDIT', 'VIEW', or null. */
async function accessTo(shareId, account, { withText = false } = {}) {
  const share = await prisma.sharedDocument.findUnique({
    where: { id: shareId },
    select: {
      ...ABOUT,
      ...(withText ? { textIv: true, text: true } : {}),
      owner: { select: { name: true, email: true } },
      people: { where: { userId: account.id } },
    },
  });
  const grant = share?.people[0];
  const role = !share ? null : share.ownerId === account.id ? 'OWNER' : grant?.permission ?? null;
  return role ? { share, role, grant } : null;
}

/** Everyone who can read a document: its owner, and the people on the list. */
const canRead = (userId) => ({ OR: [{ ownerId: userId }, { people: { some: { userId } } }] });

const ownShare = (shareId, account) =>
  prisma.sharedDocument.findFirst({ where: { id: shareId, ownerId: account.id }, select: ABOUT });

/** Who made the last change, as far as this reader should know. */
const changedBy = (share, account) =>
  (share.updatedById === account.id ? 'you' : share.updatedById === share.ownerId ? 'owner' : 'someone');

/* ---------------------------------------------------------------------------
   Routes
   ------------------------------------------------------------------------- */

export default async function shareRoutes(app) {
  app.addHook('preHandler', requireUser);
  // Even encrypted, a copy has no business staying in somebody's browser cache.
  app.addHook('onSend', async (request, reply) => { reply.header('cache-control', 'no-store'); });

  /* ---- Keys ---- */

  const keyOf = ({ publicKey, privateIv, privateKey, discoverable }) => ({ publicKey, privateIv, privateKey, discoverable });

  app.get('/sharing/key', async (request, reply) => {
    const key = await prisma.userKey.findUnique({ where: { userId: request.account.id } });
    if (!key) return refuse(reply, 404, 'no_key', 'This account has no sharing key yet.');
    return { key: keyOf(key) };
  });

  app.post('/sharing/key', async (request, reply) => {
    const body = readBody(keyBody, request, reply);
    if (!body) return reply;
    if (!isRsaKey(body.publicKey)) return refuse(reply, 400, 'invalid', 'That is not a usable public key.');
    try {
      const key = await prisma.userKey.create({ data: { userId: request.account.id, ...body } });
      return { key: keyOf(key) };
    } catch (error) {
      // Another device was first. Replacing its key would lock this account
      // out of everything already shared with it.
      if (isDuplicate(error)) return refuse(reply, 409, 'key_exists', 'This account already has a sharing key.');
      throw error;
    }
  });

  app.patch('/sharing/key', async (request, reply) => {
    const body = readBody(discoverableBody, request, reply);
    if (!body) return reply;
    const { count } = await prisma.userKey.updateMany({ where: { userId: request.account.id }, data: body });
    if (!count) return refuse(reply, 404, 'no_key', 'This account has no sharing key yet.');
    return { ok: true };
  });

  // A POST, so the address stays out of URLs and server logs.
  app.post('/sharing/lookup', async (request, reply) => {
    const body = readBody(lookupBody, request, reply);
    if (!body) return reply;
    const user = await findReceiver(request, reply, body.email);
    if (!user) return reply;
    return { email: user.email, publicKey: user.shareKey.publicKey };
  });

  /* ---- Sharing a document ---- */

  app.post('/shares', { bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
    const body = readBody(createBody, request, reply);
    if (!body) return reply;
    if (await prisma.sharedDocument.count({ where: { ownerId: request.account.id } }) >= MAX_SHARED_DOCUMENTS) {
      return refuse(reply, 403, 'too_many', `You can share ${MAX_SHARED_DOCUMENTS} documents at a time. Stop sharing one first.`);
    }
    const receiver = await findReceiver(request, reply, body.person.email);
    if (!receiver) return reply;
    try {
      const share = await prisma.sharedDocument.create({
        data: {
          docId: body.docId,
          ownerId: request.account.id,
          ownerKey: body.ownerKey,
          titleIv: body.title.iv,
          title: body.title.ciphertext,
          textIv: body.text.iv,
          text: bytes(body.text.ciphertext),
          updatedById: request.account.id,
          people: { create: { userId: receiver.id, permission: body.person.permission, wrappedKey: body.person.wrappedKey } },
        },
        select: { id: true, revision: true, keyVersion: true },
      });
      return { share };
    } catch (error) {
      if (isDuplicate(error)) return refuse(reply, 409, 'already_shared', 'This document is already shared. Try again in a moment.');
      throw error;
    }
  });

  app.get('/shares/mine', async (request) => {
    const shares = await prisma.sharedDocument.findMany({
      where: { ownerId: request.account.id },
      select: {
        ...ABOUT,
        _count: { select: { comments: true } },
        people: {
          orderBy: { createdAt: 'asc' },
          include: { user: { select: { email: true, shareKey: { select: { publicKey: true } } } } },
        },
      },
    });
    return {
      shares: shares.map((share) => ({
        id: share.id,
        docId: share.docId,
        ownerKey: share.ownerKey,
        keyVersion: share.keyVersion,
        rekeyNeeded: share.rekeyNeeded,
        revision: share.revision,
        commentRevision: share.commentRevision,
        comments: share._count.comments,
        updatedAt: share.updatedAt,
        // Null when it was this account. An address the owner added is no news to them.
        updatedBy: share.updatedById === request.account.id
          ? null
          : share.people.find((entry) => entry.userId === share.updatedById)?.user.email ?? 'someone you shared it with',
        people: share.people.map((entry) => ({
          id: entry.id,
          email: entry.user.email,
          permission: entry.permission,
          publicKey: entry.user.shareKey?.publicKey ?? null,
        })),
      })),
    };
  });

  app.get('/shares/with-me', async (request) => {
    const grants = await prisma.shareGrant.findMany({
      where: { userId: request.account.id },
      include: { share: { select: { ...ABOUT, owner: { select: { name: true, email: true } } } } },
    });
    return {
      shares: grants.map(({ share, ...grant }) => ({
        id: share.id,
        personId: grant.id,
        owner: share.owner,
        permission: grant.permission,
        wrappedKey: grant.wrappedKey,
        keyVersion: share.keyVersion,
        title: { iv: share.titleIv, ciphertext: share.title },
        updatedAt: share.updatedAt,
      })),
    };
  });

  app.get('/shares/:id', async (request, reply) => {
    const access = await accessTo(request.params.id, request.account, { withText: true });
    if (!access) return notFound(reply);
    const { share, role, grant } = access;
    return {
      share: {
        id: share.id,
        personId: grant?.id ?? null,
        role,
        owner: share.owner,
        wrappedKey: role === 'OWNER' ? share.ownerKey : grant.wrappedKey,
        keyVersion: share.keyVersion,
        revision: share.revision,
        updatedAt: share.updatedAt,
        changedBy: changedBy(share, request.account),
        title: { iv: share.titleIv, ciphertext: share.title },
        text: { iv: share.textIv, ciphertext: Buffer.from(share.text).toString('base64') },
      },
    };
  });

  app.get('/shares/:id/status', async (request, reply) => {
    const access = await accessTo(request.params.id, request.account);
    if (!access) return notFound(reply);
    const { share, role } = access;
    const { revision, commentRevision, keyVersion } = share;
    return { role, revision, commentRevision, keyVersion, changedBy: changedBy(share, request.account) };
  });

  /* ---- Changing it ---- */

  /** The answer to something sealed with a key that is not the current one. */
  const wrongKey = (reply, share, now) => (share.rekeyNeeded
    ? refuse(reply, 409, 'rekey_needed', 'The list of people changed. This can be saved once the owner’s DocuMend has replaced the key.', now)
    : refuse(reply, 409, 'key_changed', 'This document has a new key.', now));

  /** Why a save did not go through. The write itself already refused it. */
  async function explain(request, reply, body) {
    const access = await accessTo(request.params.id, request.account);
    if (!access) return notFound(reply);
    const { share, role } = access;
    if (role === 'VIEW') return refuse(reply, 403, 'view_only', 'You can read this document, but not change it.');
    const now = { revision: share.revision, keyVersion: share.keyVersion, changedBy: changedBy(share, request.account) };
    if (share.revision !== body.expectedRevision) {
      return refuse(reply, 409, 'revision_conflict', 'Someone else changed this document.', now);
    }
    return wrongKey(reply, share, now);
  }

  app.put('/shares/:id', { bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
    const body = readBody(saveBody, request, reply);
    if (!body) return reply;
    const me = request.account.id;
    const { count } = await prisma.sharedDocument.updateMany({
      where: {
        id: request.params.id,
        revision: body.expectedRevision,
        keyVersion: body.keyVersion,
        rekeyNeeded: false,
        // Only the owner names the document.
        ...(body.title
          ? { ownerId: me }
          : { OR: [{ ownerId: me }, { people: { some: { userId: me, permission: 'EDIT' } } }] }),
      },
      data: {
        ...(body.title ? { titleIv: body.title.iv, title: body.title.ciphertext } : {}),
        textIv: body.text.iv,
        text: bytes(body.text.ciphertext),
        revision: { increment: 1 },
        updatedById: me,
        updatedAt: new Date(),
      },
    });
    if (!count) return explain(request, reply, body);
    return { revision: body.expectedRevision + 1 };
  });

  /**
   * The same text and comments under a new key, locked again for everyone who
   * still has access. The revision stays: nothing was edited.
   */
  app.post('/shares/:id/rekey', { bodyLimit: MAX_REKEY_BYTES }, async (request, reply) => {
    const body = readBody(rekeyBody, request, reply);
    if (!body) return reply;
    const share = await ownShare(request.params.id, request.account);
    if (!share) return notFound(reply);

    const done = await prisma.$transaction(async (tx) => {
      const { count } = await tx.sharedDocument.updateMany({
        where: { id: share.id, ownerId: request.account.id, revision: body.expectedRevision, keyVersion: body.keyVersion },
        data: {
          ownerKey: body.ownerKey,
          keyVersion: { increment: 1 },
          rekeyNeeded: false,
          titleIv: body.title.iv,
          title: body.title.ciphertext,
          textIv: body.text.iv,
          text: bytes(body.text.ciphertext),
        },
      });
      if (!count) return false;
      // Everyone still on the list needs the new key, and nobody else may get it.
      const people = await tx.shareGrant.findMany({ where: { shareId: share.id }, select: { id: true } });
      const given = new Map(body.people.map((entry) => [entry.id, entry.wrappedKey]));
      if (given.size !== people.length || people.some(({ id }) => !given.has(id))) throw new Error('people_changed');
      for (const { id } of people) await tx.shareGrant.update({ where: { id }, data: { wrappedKey: given.get(id) } });

      const comments = await tx.sharedComment.findMany({ where: { shareId: share.id } });
      if (!comments.length) return true;
      // A tab opened before there were comments. Without them it would leave every one unreadable.
      if (!body.comments) throw new Error('reload_needed');
      const resealed = new Map(body.comments.map((entry) => [entry.id, entry.body]));
      if (comments.some(({ id }) => !resealed.has(id))) throw new Error('comments_changed');
      // Taken out and put back in two steps: one step for each would take longer than a request may.
      await tx.sharedComment.deleteMany({ where: { shareId: share.id } });
      await tx.sharedComment.createMany({
        data: comments.map((entry) => {
          const now = resealed.get(entry.id);
          return now ? { ...entry, iv: now.iv, body: now.ciphertext, keyVersion: body.keyVersion + 1 } : entry;
        }),
      });
      return true;
    }, { timeout: REKEY_TIMEOUT_MS }).catch((error) => {
      if (error.message === 'people_changed' || error.message === 'comments_changed') return false;
      if (error.message === 'reload_needed') return null;
      throw error;
    });
    if (done === null) return refuse(reply, 400, 'reload_needed', 'This page is out of date. Reload it and try again.');
    if (!done) return refuse(reply, 409, 'revision_conflict', 'This document changed in the meantime. Try again.');
    return { keyVersion: body.keyVersion + 1 };
  });

  // Comments live nowhere else, so ending a share that has some must be asked for by name.
  app.delete('/shares/:id', async (request, reply) => {
    const share = await ownShare(request.params.id, request.account);
    if (!share) return { ok: true };
    if (request.query.comments !== 'delete' && await prisma.sharedComment.count({ where: { shareId: share.id } })) {
      return refuse(reply, 400, 'has_comments', 'This document has comments. Reload the page and try again.');
    }
    await prisma.sharedDocument.deleteMany({ where: { id: share.id, ownerId: request.account.id } });
    return { ok: true };
  });

  /* ---- People ---- */

  app.put('/shares/:id/people', async (request, reply) => {
    const body = readBody(personBody, request, reply);
    if (!body) return reply;
    const share = await ownShare(request.params.id, request.account);
    if (!share) return notFound(reply);
    if (share.rekeyNeeded || share.keyVersion !== body.keyVersion) {
      return refuse(reply, 409, 'key_changed', 'This document has a new key. Try again.');
    }
    const receiver = await findReceiver(request, reply, body.email);
    if (!receiver) return reply;
    if (await prisma.shareGrant.count({ where: { shareId: share.id, userId: { not: receiver.id } } }) >= MAX_PEOPLE) {
      return refuse(reply, 403, 'too_many', `A document can be shared with ${MAX_PEOPLE} people.`);
    }
    const access = { permission: body.permission, wrappedKey: body.wrappedKey };
    await prisma.shareGrant.upsert({
      where: { shareId_userId: { shareId: share.id, userId: receiver.id } },
      create: { shareId: share.id, userId: receiver.id, ...access },
      update: access,
    });
    return { ok: true };
  });

  app.patch('/shares/:id/people/:pid', async (request, reply) => {
    const body = readBody(permissionBody, request, reply);
    if (!body) return reply;
    const { count } = await prisma.shareGrant.updateMany({
      where: { id: request.params.pid, shareId: request.params.id, share: { ownerId: request.account.id } },
      data: body,
    });
    if (!count) return refuse(reply, 404, 'not_found', 'That person is not on the list any more.');
    return { ok: true };
  });

  /** Their access ends here. The new key that should follow is the owner's browser's job. */
  app.delete('/shares/:id/people/:pid', async (request) => {
    const { id, pid } = request.params;
    const me = request.account.id;
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.shareGrant.deleteMany({
        where: { id: pid, shareId: id, OR: [{ userId: me }, { share: { ownerId: me } }] },
      });
      if (count) await tx.sharedDocument.update({ where: { id }, data: { rekeyNeeded: true }, select: { id: true } });
    });
    return { ok: true };
  });

  /* ---- Comments ---- */

  const noComment = (reply) => refuse(reply, 404, 'no_comment', 'This comment was deleted.');

  /**
   * One change to a document's comments. It starts with a write to the
   * document's own row, which checks the access, makes two changes (or a change
   * and a new key) wait for each other, and tells everyone's page to look again.
   * Answers null when done, or the reason it was not. Then nothing was changed.
   */
  const changeComments = (request, work, needs = {}) => prisma.$transaction(async (tx) => {
    const { id } = request.params;
    const { count } = await tx.sharedDocument.updateMany({
      where: { id, ...needs, ...canRead(request.account.id) },
      data: { commentRevision: { increment: 1 } },
    });
    const refused = count ? await work(tx, id) : 'refused';
    if (refused) throw Object.assign(new Error(refused), { refused });
    return null;
  }).catch((error) => {
    if (error.refused) return error.refused;
    throw error;
  });

  app.get('/shares/:id/comments', async (request, reply) => {
    const access = await accessTo(request.params.id, request.account); // its number first, so a comment added now is fetched next time
    if (!access) return notFound(reply);
    const { share, role } = access;
    const comments = await prisma.sharedComment.findMany({
      where: { shareId: share.id },
      orderBy: { createdAt: 'asc' },
      include: { author: { select: { name: true, email: true } } },
    });
    return {
      commentRevision: share.commentRevision,
      keyVersion: share.keyVersion,
      comments: comments.map(({ id, parentId, authorId, author, keyVersion, iv: sealedIv, body, resolvedAt, createdAt }) => ({
        id,
        parentId,
        keyVersion,
        body: { iv: sealedIv, ciphertext: body },
        resolvedAt,
        createdAt,
        author: {
          name: author.name,
          isYou: authorId === request.account.id,
          isOwner: authorId === share.ownerId,
          // Readers are not told each other's addresses. The owner typed them.
          ...(role === 'OWNER' ? { email: author.email } : {}),
        },
      })),
    };
  });

  app.post('/shares/:id/comments', async (request, reply) => {
    const body = readBody(commentBody, request, reply);
    if (!body) return reply;
    const refused = await changeComments(request, async (tx, shareId) => {
      if (await tx.sharedComment.count({ where: { shareId } }) >= MAX_COMMENTS) return 'too_many';
      if (body.parentId && !await tx.sharedComment.findFirst({ where: { id: body.parentId, shareId, parentId: null } })) return 'no_comment';
      await tx.sharedComment.create({
        data: {
          id: body.id,
          shareId,
          authorId: request.account.id,
          parentId: body.parentId ?? null,
          keyVersion: body.keyVersion,
          iv: body.body.iv,
          body: body.body.ciphertext,
        },
      });
      return null;
    }, { keyVersion: body.keyVersion, rekeyNeeded: false }).catch((error) => {
      if (isDuplicate(error)) return 'exists';
      throw error;
    });
    if (refused === 'too_many') return refuse(reply, 403, 'too_many', `A document can have ${MAX_COMMENTS} comments. Delete some first.`);
    if (refused === 'no_comment') return noComment(reply);
    if (refused === 'exists') return refuse(reply, 409, 'comment_exists', 'This comment was already saved.');
    if (refused) {
      const access = await accessTo(request.params.id, request.account);
      return access ? wrongKey(reply, access.share) : notFound(reply);
    }
    return { ok: true };
  });

  app.patch('/shares/:id/comments/:cid', async (request, reply) => {
    const body = readBody(resolveBody, request, reply);
    if (!body) return reply;
    const refused = await changeComments(request, async (tx, shareId) => {
      const { count } = await tx.sharedComment.updateMany({
        where: { id: request.params.cid, shareId, parentId: null },
        data: { resolvedAt: body.resolved ? new Date() : null },
      });
      return count ? null : 'no_comment';
    });
    if (refused) return refused === 'no_comment' ? noComment(reply) : notFound(reply);
    return { ok: true };
  });

  /** A thread's first comment takes the replies with it. */
  app.delete('/shares/:id/comments/:cid', async (request, reply) => {
    const me = request.account.id;
    const refused = await changeComments(request, async (tx, shareId) => {
      const { count } = await tx.sharedComment.deleteMany({
        where: { id: request.params.cid, shareId, OR: [{ authorId: me }, { share: { ownerId: me } }] },
      });
      return count ? null : 'no_comment';
    });
    if (refused) return refused === 'no_comment' ? noComment(reply) : notFound(reply);
    return { ok: true };
  });
}
