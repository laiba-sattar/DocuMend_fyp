/**
 * atRest.js — text is encrypted inside this browser, not only when it leaves
 * it (S3).
 *
 * Who it applies to: anyone with a sync password. `vaults` holds a copy of
 * the account's locked key (the same record the server has, useless without
 * the password), and a row there means "this account's text is sealed in this
 * browser". Someone without a sync password has no row and nothing changes.
 *
 * The one rule everything here follows: when the account is protected and the
 * key is not at hand, ask for the password or fail. Never fall back to
 * writing plain text.
 */
import { db } from './db';
import { wipeAllData } from './quota';
import { getVaultKey, peekVaultKey, requestUnlock, restoreVaultKey } from './vaultSession';
import { ANOTHER_ACCOUNT, accountId } from './owner';
import { isForeign, isPlain, openText, plainFields, sealAll, sealFields } from './textSeal.js';

function lockedError() {
  const error = new Error('Your documents are locked. Enter your sync password to open them.');
  error.code = 'vault_locked';
  return error;
}

/** Errors whose message was written for the reader; anything else gets `fallback`. */
const SHOWN = new Set(['plan_limit', 'vault_locked', 'other_account', 'unreadable']);
export const messageFor = (error, fallback) => (SHOWN.has(error?.code) ? error.message : fallback);

/* ---------------------------------------------------------------------------
   Is this account protected here?
   ------------------------------------------------------------------------- */

/** This browser's copy of the signed-in account's locked key, if it has one. */
export async function localVault() {
  const userId = accountId();
  return userId ? (await db.vaults.get(userId))?.record ?? null : null;
}

export async function rememberVault(record) {
  const userId = accountId();
  if (userId) await db.vaults.put({ userId, record });
}

/**
 * Erases this account's documents here but keeps it protected, so whatever is
 * written next is still encrypted. Closing the account uses wipeAllData and
 * keeps nothing.
 */
export async function eraseDocuments() {
  const record = await localVault();
  await wipeAllData();
  if (record) await rememberVault(record);
}

export const isProtected = async () => Boolean(await localVault());

/* ---------------------------------------------------------------------------
   Getting the key
   ------------------------------------------------------------------------- */

/** The vault key. Asks for the sync password when it is locked, unless `ask` is false. */
export async function currentKey({ ask = true } = {}) {
  // A refresh restores the key a moment after the page opens; wait for that
  // rather than asking someone who unlocked this tab a minute ago.
  if (!getVaultKey()) await restoreVaultKey();
  if (!getVaultKey() && ask) await requestUnlock();
  const key = getVaultKey();
  if (!key) throw lockedError();
  return key;
}

/** Waits until this account may write text here. Nothing to wait for when it is not protected. */
export async function ensureUnlocked() {
  if (!getVaultKey() && await isProtected()) await currentKey();
}

/* ---------------------------------------------------------------------------
   Reading and writing text
   ------------------------------------------------------------------------- */

/** The record with its text opened. */
export async function openRecord(record, { ask = true } = {}) {
  if (!record) return record;
  if (!record.sealed && (getVaultKey() || !(await isProtected()))) {
    return { ...record, content: record.content ?? '' };
  }
  const key = await currentKey({ ask });
  return { ...record, content: await openText(key, record) };
}

/**
 * The fields to store for new text: sealed when there is a key, plain when the
 * account has no sync password. `existing` is the record being replaced; text
 * sealed by another account is never overwritten.
 */
export async function fieldsFor(text, existing, { key = getVaultKey(), ask = true } = {}) {
  let vaultKey = key;
  if (!vaultKey && (existing?.sealed || await isProtected())) vaultKey = await currentKey({ ask });
  if (!vaultKey) return plainFields(text);
  if (await isForeign(vaultKey, existing)) await openText(vaultKey, existing); // throws `other_account`
  return sealFields(vaultKey, text);
}

/* ---------------------------------------------------------------------------
   Sealing what was saved before
   ------------------------------------------------------------------------- */

const storeOf = (table, isOwn) => ({
  plainIds: () => table.filter((record) => isPlain(record) && isOwn(record)).primaryKeys(),
  read: (id) => table.get(id),
  replace: (id, expected, fields) => db.transaction('rw', table, async () => {
    const now = await table.get(id);
    if (!isPlain(now) || now.content !== expected) return false;
    await table.update(id, fields);
    return true;
  }),
});

/**
 * Encrypts text this account saved before the vault was opened. Runs after
 * every unlock: with nothing left to do it only looks. `updatedAt` is left
 * alone, because encrypting a document is not editing it.
 *
 * Only documents known to be this account's: sealed with this key, somebody
 * else's text would be lost to them. An old document that names no owner waits
 * until it has one (sync/vaultSetup.js calls this again then).
 */
export async function sealStoredText() {
  const key = peekVaultKey(); // also runs on a timer, which is nobody using the tab
  const userId = accountId();
  if (!key || !userId) return 0;
  let count = 0;
  // Twice, because a version can be copied from a document while the first
  // round is still on its way to it.
  for (let round = 0; round < 2; round += 1) {
    const own = new Set(await db.documents.filter((doc) => doc.ownerId === userId).primaryKeys());
    count += await sealAll(key, storeOf(db.documents, (doc) => own.has(doc.id)));
    count += await sealAll(key, storeOf(db.versions, (version) => own.has(version.docId)));
  }
  return count;
}

/**
 * Before 24 Dec 2026 the step above sealed everybody's text, so somebody who
 * shares this browser may have documents only this key opens. They are put
 * back as they were. Not when that account has a sync password: its text must
 * never be written plain.
 */
export async function giveBackText() {
  const key = peekVaultKey();
  const userId = accountId();
  if (!key || !userId) return;
  const isProtectedToo = new Set(await db.vaults.toCollection().primaryKeys());
  const theirs = await db.documents.filter(({ ownerId }) => Boolean(ownerId) && ownerId !== userId && ownerId !== ANOTHER_ACCOUNT && !isProtectedToo.has(ownerId)).primaryKeys();
  if (!theirs.length) return;
  const giveBack = async (table, records) => {
    for (const record of records) {
      if (!record.sealed || await isForeign(key, record)) continue;
      const text = await openText(key, record).catch(() => null);
      if (text === null) continue; // damaged: it stays as it is
      await table.where(':id').equals(record.id).filter(({ sealed }) => sealed?.ciphertext === record.sealed.ciphertext).modify((now) => {
        now.content = text;
        delete now.sealed;
        delete now.contentLength;
      });
    }
  };
  await giveBack(db.documents, await db.documents.bulkGet(theirs));
  await giveBack(db.versions, await db.versions.where('docId').anyOf(theirs).toArray());
}
