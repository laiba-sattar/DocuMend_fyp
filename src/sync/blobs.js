/**
 * blobs.js — the encrypted copy of each document's TEXT, sent to the server
 * and downloaded on another device. Metadata sync (sync/metadata.js) is
 * separate and still sends no text.
 *
 * The server only receives ciphertext sealed with the vault key
 * (storage/vault.js). This file never sends plaintext, and it does nothing at
 * all while the vault is locked. Text it brings in is sealed again for this
 * browser before it is stored, and text another account sealed here is left
 * alone.
 *
 * Writes go through a queue, like metadata: one row per document, drained a
 * few seconds after the last change. Each upload says which server version it
 * is based on, so two devices editing the same document cannot silently
 * overwrite each other — the loser keeps its text as a version snapshot.
 *
 * The account's list says which version the server holds of each copy
 * (`blobVersion` in `remoteDocs`). A newer one replaces a document only while
 * it is not on screen (storage/openLock.js). On screen, the editor shows a note,
 * and nothing of that document is sent until the newer copy is loaded.
 */
import { db, newId } from '../storage/db';
import { api } from '../api/client';
import { encryptContent, decryptContent } from '../storage/vault';
import { getVaultKey, peekVaultKey } from '../storage/vaultSession';
import { whileClosed } from '../storage/openLock';
import { accountId, isMine, mineOf } from '../storage/owner';
import { afterListed, pullRemote, remoteListAsked } from './metadata';
import { wordsInHtml } from '../storage/html';
import { copyFields, isForeign, openText, sealFields, textLength } from '../storage/textSeal.js';
import { logEvent } from '../storage/auditLog';

const DEBOUNCE_MS = 4000;
const CHECK_EVERY_MS = 60 * 1000;
let timer = null;
let checkTimer = null;
let draining = false;

/** Every tab takes turns, so an upload never runs while a newer copy is being taken in. */
const inTurn = (work) => (navigator.locks ? navigator.locks.request('documend-blobs', work) : work());

/**
 * One line in the activity log for one round of uploads or downloads. Writing
 * for an hour uploads hundreds of times, so a document that was logged in the
 * last hour is not logged again.
 */
const LOG_AGAIN_AFTER_MS = 60 * 60 * 1000;
const loggedAt = new Map();
function logTransfer(event, ids) {
  const fresh = ids.filter((id) => Date.now() - (loggedAt.get(event + id) ?? 0) >= LOG_AGAIN_AFTER_MS);
  fresh.forEach((id) => loggedAt.set(event + id, Date.now()));
  if (fresh.length === 1) logEvent(event, { docId: fresh[0] });
  else if (fresh.length > 1) logEvent(event, { detail: `${fresh.length} documents` });
}

const bytesOf = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

async function fingerprint(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function scheduleDrain() {
  if (timer) return;
  timer = window.setTimeout(() => {
    timer = null;
    drainBlobs();
  }, DEBOUNCE_MS);
}
afterListed(scheduleDrain);

/** Remember that this document's text changed. Does nothing while the vault is locked. */
export function queueBlobUpload(id) {
  if (!id || !getVaultKey()) return;
  db.blobQueue.put({ id, queuedAt: Date.now() }).catch(() => {});
  scheduleDrain();
}

/** Removes the encrypted copy from the server. Best effort — the document is already gone here. */
export function queueBlobDelete(id) {
  if (!id) return;
  db.blobQueue.delete(id).catch(() => {});
  db.blobMeta.delete(id).catch(() => {});
  api.deleteBlob(id).catch(() => {});
}

/**
 * Keeps the text this device had as a version snapshot, then takes the
 * server's text. Nothing is lost silently. The two can also be the same, when
 * a shared document's change already came in through share/sharedDocs.js.
 * Text that is just the copy the server had before is simply older, and is not
 * kept again.
 */
async function resolveConflict(id, key) {
  const local = await db.documents.get(id);
  const remote = await api.getBlob(id);
  const remoteHtml = await decryptContent(key, remote);

  const localHtml = textLength(local) ? await openText(key, local).catch(() => null) : null;
  const same = localHtml === remoteHtml;
  const sentBefore = localHtml !== null && (await db.blobMeta.get(id))?.hash === await fingerprint(localHtml);
  if (textLength(local) && !same && !sentBefore) {
    await db.versions.add({
      id: newId(),
      docId: id,
      kind: 'auto',
      label: 'Before another device’s change',
      ...copyFields(local),
      wordCount: local.wordCount ?? 0,
      createdAt: Date.now(),
    });
  }
  if (!same) {
    await db.documents.update(id, { ...await sealFields(key, remoteHtml), wordCount: wordsInHtml(remoteHtml) });
    await db.shares.update(id, { pending: Date.now() }); // if it is shared, the others need this text too
  }
  await db.blobMeta.put({ docId: id, version: remote.version, hash: await fingerprint(remoteHtml) });
}

/** Whether the account holds a newer copy of this document's text than this device has. */
export async function newerElsewhere(id) {
  if (!id) return false;
  const [remote, meta] = await Promise.all([db.remoteDocs.get(id), db.blobMeta.get(id)]);
  return (remote?.blobVersion ?? 0) > (meta?.version ?? 0);
}

/**
 * Takes the account's newer copy of a document that is not on screen. Answers
 * false, and changes nothing, while it is open: what is typed there is then
 * kept here, and not sent, until the newer copy is loaded (loadNewerCopy).
 */
async function takeNewer(id, key) {
  const taken = await whileClosed(id, async () => {
    await resolveConflict(id, key);
    await db.blobQueue.delete(id);
    return true;
  });
  return taken === true;
}

/** Loads the newer copy into the document on screen. The text it replaces is kept as a version. */
export const loadNewerCopy = (id) => inTurn(async () => {
  const key = getVaultKey();
  if (!key) throw new Error('Unlock your vault first.');
  await resolveConflict(id, key);
  await db.blobQueue.delete(id);
});

/** Uploads everything waiting. Oldest first, and stops at the first sign the network or session is gone. */
export const drainBlobs = () => inTurn(async () => {
  const key = getVaultKey();
  if (!key || draining) return;
  draining = true;
  const sent = [];
  try {
    const waiting = await db.blobQueue.orderBy('queuedAt').toArray();
    for (const entry of waiting) {
      const doc = await db.documents.get(entry.id);
      if (!isMine(doc) || await isForeign(key, doc)) {
        await db.blobQueue.delete(entry.id);
        continue;
      }
      // The server refuses the copy of a document whose title has not reached
      // it yet. It goes once the title has: see afterListed() above.
      if ((await db.syncQueue.get(entry.id))?.op === 'upsert') continue;
      try {
        // Sent over a newer copy, this text would replace it.
        if (await newerElsewhere(entry.id)) {
          await takeNewer(entry.id, key);
          continue;
        }
        const text = await openText(key, doc);
        const sealed = await encryptContent(key, text);
        const meta = await db.blobMeta.get(entry.id);
        const saved = await api.putBlob(entry.id, bytesOf(sealed.ciphertext), {
          iv: sealed.iv,
          expectedVersion: meta?.version ?? 0,
        });
        await db.blobMeta.put({ docId: entry.id, version: saved.version, hash: await fingerprint(text) });
        await db.blobQueue.delete(entry.id);
        sent.push(entry.id);
      } catch (error) {
        if (error?.status === 409) {
          await pullRemote(); // the list now says which version is newer
          await takeNewer(entry.id, key);
          continue;
        }
        // This browser's copy cannot be opened, so there is nothing to send;
        // the copy on the server stays as it is.
        if (error?.code === 'unreadable') {
          await db.blobQueue.delete(entry.id);
          continue;
        }
        // Offline or signed out: keep the rest for next time.
        if (!error?.status || error.status === 401) break;
        await db.blobQueue.delete(entry.id);
        console.warn('[sync] the server refused an encrypted copy:', error.message);
      }
    }
  } finally {
    draining = false;
    logTransfer('sync-up', sent);
  }
});

/** Downloads one document's text from the server and opens it: { html, fields, meta } to store. */
async function download(id) {
  const key = getVaultKey();
  if (!key) throw new Error('Unlock your vault first.');
  const remote = await api.getBlob(id);
  const html = await decryptContent(key, remote);
  return {
    html,
    fields: { ...await sealFields(key, html), wordCount: wordsInHtml(html) },
    meta: { docId: id, version: remote.version, hash: await fingerprint(html) },
  };
}

/** Downloads one document's text from the server, decrypts it and stores it here. */
export async function pullBlob(id) {
  const { html, fields, meta } = await download(id);
  await db.transaction('rw', db.documents, db.blobMeta, async () => {
    await db.documents.update(id, fields);
    await db.blobMeta.put(meta);
  });
  return html;
}

/**
 * On a device that has never seen a document's text, creates the local record
 * from the account's metadata (if it is not here yet) and fills in the text.
 * Shared by `pullMissingBlobs` (every remote document, run right after
 * unlock) and `pullRemoteDocument` (one document, on demand — e.g. MyDocuments
 * opening a card for a document that only exists on another device so far).
 * Answers whether anything was downloaded.
 *
 * The record is written only once its text is here, in the same step. Written
 * first, it would open as an empty page, and whatever was typed into that page
 * would replace the text in the account.
 */
async function materializeAndPull(row) {
  if (textLength(await db.documents.get(row.id))) return false;
  const { fields, meta } = await download(row.id);
  const when = new Date(row.deviceUpdatedAt).getTime();
  return db.transaction('rw', db.documents, db.blobMeta, async () => {
    const local = await db.documents.get(row.id);
    if (textLength(local)) return false; // it arrived some other way meanwhile
    if (local) {
      await db.documents.update(row.id, fields);
    } else {
      await db.documents.put({
        id: row.id,
        title: row.title,
        type: row.type ?? 'Other',
        category: row.category ?? 'Draft',
        folderId: row.folderId ?? 'root',
        checks: [],
        tint: 'sage',
        format: 'DOCX',
        source: 'created',
        status: 'draft',
        syncStatus: 'synced',
        ownerId: accountId(),
        createdAt: when,
        updatedAt: when,
        ...fields,
      });
    }
    await db.blobMeta.put(meta);
    return true;
  });
}

/**
 * On a device that has never seen a document's text, creates the local record
 * from the account's metadata and fills in the text. Only documents the
 * account lists in `remoteDocs` are considered.
 */
export async function pullMissingBlobs() {
  if (!getVaultKey()) return;
  const remote = await db.remoteDocs.toArray();
  const received = [];
  for (const row of remote) {
    try {
      if (await materializeAndPull(row)) received.push(row.id);
    } catch (error) {
      if (!error?.status || error.status === 401) break;
    }
  }
  logTransfer('sync-down', received);
}

/**
 * Downloads one specific document that the account's metadata lists but this
 * device has never pulled the text for — e.g. the reader opened a MyDocuments
 * card for a document created on another device. Throws if the vault is
 * locked or the id is not actually one of theirs.
 */
export async function pullRemoteDocument(id) {
  if (!getVaultKey()) throw new Error('Unlock your vault first.');
  const row = await db.remoteDocs.get(id);
  if (!row) throw new Error('That document is not in this account.');
  if (await materializeAndPull(row)) logTransfer('sync-down', [id]);
}

/** Takes in every newer copy the account holds, for the documents that are here and not on screen. */
export const pullNewerBlobs = () => inTurn(async () => {
  const key = peekVaultKey(); // also run on a timer, which is nobody using the tab
  if (!key) return;
  const received = [];
  for (const row of await db.remoteDocs.toArray()) {
    if (!await newerElsewhere(row.id) || !textLength(await db.documents.get(row.id))) continue;
    try {
      if (await takeNewer(row.id, key)) received.push(row.id);
    } catch (error) {
      if (!error?.status || error.status === 401) break;
    }
  }
  logTransfer('sync-down', received);
});

/** Asks the account for newer copies now: on a timer, and when the tab or the connection comes back. */
async function checkNow() {
  if (document.visibilityState !== 'visible' || !peekVaultKey()) return;
  await pullRemote();
  await pullNewerBlobs().catch(() => {});
}

/**
 * Called once the vault is unlocked. Queues any local text the server does
 * not have the latest copy of, uploads it, then fetches what other devices
 * have added or changed.
 */
export async function startBlobSync() {
  const key = getVaultKey();
  if (!key) return;
  const docs = mineOf(await db.documents.toArray());
  for (const doc of docs) {
    if (!textLength(doc) || await isForeign(key, doc)) continue;
    const meta = await db.blobMeta.get(doc.id);
    // A copy this browser cannot open must not stop the others from syncing.
    const text = await openText(key, doc).catch(() => null);
    if (text === null) continue;
    if (!meta || meta.hash !== (await fingerprint(text))) {
      await db.blobQueue.put({ id: doc.id, queuedAt: Date.now() });
    }
  }
  await drainBlobs();
  await pullMissingBlobs();
  // After a reload the stored list is the old one; the new one is on its way.
  remoteListAsked().then(pullNewerBlobs).catch(() => {});
  if (checkTimer) return;
  checkTimer = window.setInterval(checkNow, CHECK_EVERY_MS);
  window.addEventListener('online', checkNow);
  document.addEventListener('visibilitychange', checkNow);
}
