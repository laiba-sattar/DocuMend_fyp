/**
 * vault.js — encrypted sync storage. The server keeps ciphertext and wrapped
 * keys only; it cannot read a document or unwrap the vault key.
 *
 *   PUT    /vault                    store the wrapped vault keys (once per account)
 *   GET    /vault                    fetch them on a new device
 *   PUT    /documents/:id/blob       upload one document's ciphertext
 *   GET    /documents/:id/blob       download it
 *   DELETE /documents/:id/blob       remove it
 *
 * Blob uploads carry an optimistic-concurrency version: the client sends the
 * version it last saw in `x-expected-version`, and a mismatch is refused with
 * 409 so one device never silently overwrites another device's newer edit.
 *
 * The sealed bytes live in the DocumentBlob row, with their version, IV and
 * size. They used to be files in api/storage/blobs/<userId>/<docId>.bin, but a
 * host like Render wipes its disk at every restart. A file from then is still
 * read, and is removed when the document is next saved.
 */
import { z } from 'zod';
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { prisma } from '../lib/prisma.js';
import { requireUser, SAFE_ID } from '../lib/guards.js';

const OLD_BLOB_ROOT = fileURLToPath(new URL('../../storage/blobs', import.meta.url));
const MAX_BLOB_BYTES = 20 * 1024 * 1024;
const MAX_ACCOUNT_BYTES = 200 * 1024 * 1024; // all encrypted copies of one account
const IV_PATTERN = /^[A-Za-z0-9+/]{16}$/; // 12 bytes, base64

const vaultBody = z.object({
  passSalt: z.string().min(1).max(200),
  passIv: z.string().min(1).max(200),
  wrappedByPass: z.string().min(1).max(2000),
  recSalt: z.string().min(1).max(200),
  recIv: z.string().min(1).max(200),
  wrappedByRecovery: z.string().min(1).max(2000),
});

/** Where a copy saved before the database held them would be. */
function oldBlobPath(userId, docId) {
  return path.join(OLD_BLOB_ROOT, userId, `${docId}.bin`);
}

function refuse(reply, code, message) {
  return reply.code(code).send({ error: code === 404 ? 'not_found' : 'invalid', message });
}

function conflict(reply, currentVersion) {
  return reply.code(409).send({ error: 'version_conflict', currentVersion, message: 'This document changed on another device.' });
}

export default async function vaultRoutes(app) {
  // Raw ciphertext arrives as bytes, not JSON. Scoped to this plugin only.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_BLOB_BYTES }, (request, body, done) => {
    done(null, body);
  });

  app.addHook('preHandler', requireUser);

  app.put('/vault', async (request, reply) => {
    const parsed = vaultBody.safeParse(request.body);
    if (!parsed.success) return refuse(reply, 400, 'The vault keys are not in the expected shape.');
    await prisma.userVault.upsert({
      where: { userId: request.account.id },
      create: { userId: request.account.id, ...parsed.data },
      update: parsed.data,
    });
    return reply.send({ ok: true });
  });

  app.get('/vault', async (request, reply) => {
    const vault = await prisma.userVault.findUnique({ where: { userId: request.account.id } });
    if (!vault) return reply.code(404).send({ error: 'no_vault', message: 'Encrypted sync is not set up on this account yet.' });
    const record = {
      passSalt: vault.passSalt,
      passIv: vault.passIv,
      wrappedByPass: vault.wrappedByPass,
      recSalt: vault.recSalt,
      recIv: vault.recIv,
      wrappedByRecovery: vault.wrappedByRecovery,
    };
    return reply.send({ vault: record });
  });

  app.put('/documents/:id/blob', async (request, reply) => {
    const { id } = request.params;
    if (!SAFE_ID.test(id)) return refuse(reply, 400, 'That document id is not valid.');

    const iv = request.headers['x-iv'];
    if (typeof iv !== 'string' || !IV_PATTERN.test(iv)) return refuse(reply, 400, 'The encryption IV is missing or malformed.');

    const expected = Number(request.headers['x-expected-version'] ?? 0);
    if (!Number.isInteger(expected) || expected < 0) return refuse(reply, 400, 'The expected version is not valid.');

    const owned = await prisma.documentMeta.findUnique({ where: { id } });
    if (!owned || owned.userId !== request.account.id) return refuse(reply, 404, 'No such document on this account.');

    const readVersion = async () =>
      (await prisma.documentBlob.findUnique({ where: { docId: id }, select: { version: true } }))?.version ?? 0;
    const current = await readVersion();
    if (expected !== current) return conflict(reply, current);

    const bytes = request.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) return refuse(reply, 400, 'The document body is empty.');

    const copies = await prisma.documentBlob.findMany({ where: { userId: request.account.id }, select: { docId: true, sizeBytes: true } });
    const before = copies.find(({ docId }) => docId === id)?.sizeBytes ?? 0;
    const total = copies.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0) - before + bytes.length;
    if (total > MAX_ACCOUNT_BYTES && bytes.length > before) {
      return reply.code(413).send({ error: 'storage_full', message: 'The online space of this account is full (200 MB). Delete a document, or remove some pictures.' });
    }

    // One write for the bytes, the IV and the version, and only if the version
    // is still the one just read: of two devices saving at once, one is told.
    const version = current + 1;
    const copy = { version, iv, sizeBytes: bytes.length, bytes };
    const { count } = current === 0
      ? await prisma.documentBlob.createMany({ data: [{ docId: id, userId: request.account.id, ...copy }], skipDuplicates: true })
      : await prisma.documentBlob.updateMany({ where: { docId: id, version: current }, data: copy });
    if (count === 0) return conflict(reply, await readVersion());

    await rm(oldBlobPath(request.account.id, id), { force: true });
    return reply.send({ version });
  });

  app.get('/documents/:id/blob', async (request, reply) => {
    const { id } = request.params;
    if (!SAFE_ID.test(id)) return refuse(reply, 400, 'That document id is not valid.');

    const blob = await prisma.documentBlob.findUnique({ where: { docId: id } });
    if (!blob || blob.userId !== request.account.id) return refuse(reply, 404, 'No encrypted copy of that document exists.');

    const bytes = blob.bytes ?? await readFile(oldBlobPath(blob.userId, id)).catch(() => null);
    if (!bytes) return refuse(reply, 404, 'No encrypted copy of that document exists.');
    return reply.send({ version: blob.version, iv: blob.iv, ciphertext: Buffer.from(bytes).toString('base64') });
  });

  app.delete('/documents/:id/blob', async (request, reply) => {
    const { id } = request.params;
    if (!SAFE_ID.test(id)) return refuse(reply, 400, 'That document id is not valid.');

    const { count } = await prisma.documentBlob.deleteMany({ where: { docId: id, userId: request.account.id } });
    if (count > 0) await rm(oldBlobPath(request.account.id, id), { force: true });
    return reply.send({ ok: true });
  });
}
