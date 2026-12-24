/**
 * documents.js — the document list, without the documents.
 *
 *   GET    /documents        the signed-in user's metadata, newest first
 *   PUT    /documents/:id    add or update one document's metadata
 *   DELETE /documents/:id    mark it deleted
 *
 * The one rule this file enforces above all: **the text never comes here.**
 * A request carrying `content` is refused with 400, not quietly ignored — a
 * bug in the app should fail loudly rather than leak a thesis to the server.
 */
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requireUser, SAFE_ID } from '../lib/guards.js';

const MAX_DOCUMENTS = 1000; // for one account: far more than anyone writes, and an end to it
const KEEP_DELETED_MS = 90 * 24 * 60 * 60 * 1000;

const metadataBody = z.object({
  title: z.string().min(1).max(300),
  type: z.string().max(40).default('Other'),
  category: z.string().max(40).default('Draft'),
  folderId: z.string().max(80).default('root'),
  wordCount: z.number().int().min(0).max(10_000_000).default(0),
  pages: z.number().int().min(1).max(100_000).default(1),
  sizeBytes: z.number().int().min(0).max(2 ** 31 - 1).default(0), // the column holds no more
  deviceUpdatedAt: z.coerce.date().min(new Date(0)).max(new Date('2200-01-01')),
});

/** Fields that would mean document text. None of them belong in a request. */
const FORBIDDEN = ['content', 'html', 'text', 'body', 'plainText'];

export default async function documentRoutes(app) {
  app.addHook('preHandler', requireUser); // every route below needs an account

  app.get('/documents', async (request) => {
    const [documents, blobs] = await Promise.all([
      prisma.documentMeta.findMany({
        where: { userId: request.account.id, deletedAt: null },
        orderBy: { deviceUpdatedAt: 'desc' },
        take: 500,
      }),
      // Which version of each encrypted copy is here, so a device can tell its own is older.
      prisma.documentBlob.findMany({
        where: { userId: request.account.id },
        select: { docId: true, version: true },
      }),
    ]);
    const versions = new Map(blobs.map((blob) => [blob.docId, blob.version]));
    return { documents: documents.map((doc) => ({ ...doc, blobVersion: versions.get(doc.id) ?? null })) };
  });

  app.put('/documents/:id', async (request, reply) => {
    const leak = FORBIDDEN.find((field) => field in Object(request.body)); // Object(): a body can also be a bare word
    if (leak) {
      return reply.code(400).send({
        error: 'content_not_allowed',
        message: `DocuMend's server never stores document text, so "${leak}" was refused.`,
      });
    }

    const parsed = metadataBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid', message: parsed.error.issues[0]?.message ?? 'Check the fields.' });
    }

    const { id } = request.params;
    if (!SAFE_ID.test(id)) return reply.code(400).send({ error: 'invalid', message: 'That document id is not valid.' });

    const owner = await prisma.documentMeta.findUnique({ where: { id } });
    if (owner && owner.userId !== request.account.id) {
      return reply.code(403).send({ error: 'forbidden', message: 'That document belongs to another account.' });
    }
    if ((!owner || owner.deletedAt) && await prisma.documentMeta.count({ where: { userId: request.account.id, deletedAt: null } }) >= MAX_DOCUMENTS) {
      return reply.code(403).send({ error: 'too_many', message: `One account holds ${MAX_DOCUMENTS} documents at most. Delete one first.` });
    }

    const document = await prisma.documentMeta.upsert({
      where: { id },
      create: { id, userId: request.account.id, ...parsed.data },
      update: { ...parsed.data, deletedAt: null, syncedAt: new Date() },
    });
    return reply.send({ document });
  });

  app.delete('/documents/:id', async (request, reply) => {
    const { id } = request.params;
    const userId = request.account.id;
    // A deleted document is not shared any more either, and leaves no encrypted
    // copy behind, whichever device deleted it and whatever else that one could send.
    await prisma.$transaction([
      prisma.sharedDocument.deleteMany({ where: { ownerId: userId, docId: id } }),
      prisma.documentBlob.deleteMany({ where: { userId, docId: id } }),
    ]);
    const document = await prisma.documentMeta.findUnique({ where: { id } });
    if (!document || document.userId !== userId) {
      return reply.code(404).send({ error: 'not_found', message: 'No such document on this account.' });
    }
    // Marked, not erased, for a while: other devices need to hear that it went.
    await prisma.$transaction([
      prisma.documentMeta.update({ where: { id }, data: { deletedAt: new Date() } }),
      prisma.documentMeta.deleteMany({ where: { userId, deletedAt: { lt: new Date(Date.now() - KEEP_DELETED_MS) } } }),
    ]);
    return reply.send({ ok: true });
  });
}
