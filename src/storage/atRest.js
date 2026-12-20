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
import { cachedUser } from '../api/client';
import { getVaultKey, requestUnlock, restoreVaultKey } from './vaultSession';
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
  const userId = cachedUser()?.id;
  return userId ? (await db.vaults.get(userId))?.record ?? null : null;
}

export async function rememberVault(record) {
  const userId = cachedUser()?.id;
  if (userId) await db.vaults.put({ userId, record });
}

/**
 * Erases every document here but keeps the account protected, so whatever is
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

const storeOf = (table) => ({
  plainIds: () => table.filter(isPlain).primaryKeys(),
  read: (id) => table.get(id),
  replace: (id, expected, fields) => db.transaction('rw', table, async () => {
    const now = await table.get(id);
    if (!isPlain(now) || now.content !== expected) return false;
    await table.update(id, fields);
    return true;
  }),
});

/**
 * Encrypts text saved before the vault was opened. Runs after every unlock:
 * with nothing left to do it only looks. `updatedAt` is left alone, because
 * encrypting a document is not editing it.
 */
export async function sealStoredText() {
  const key = getVaultKey();
  if (!key) return 0;
  let count = 0;
  // Twice, because a version can be copied from a document while the first
  // round is still on its way to it.
  for (let round = 0; round < 2; round += 1) {
    count += await sealAll(key, storeOf(db.documents));
    count += await sealAll(key, storeOf(db.versions));
  }
  return count;
}
