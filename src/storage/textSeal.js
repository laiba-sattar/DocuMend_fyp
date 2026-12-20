/**
 * textSeal.js — what encrypted text looks like inside a stored record (S3).
 *
 * A document or a version keeps its text in one of two shapes, never both:
 *
 *   plain    { content: '<p>…</p>' }
 *   sealed   { content: '', sealed: { v, keyId, iv, ciphertext }, contentLength }
 *
 * `contentLength` is the number of characters, so the size of a document can
 * be shown without opening it. `keyId` says which vault key sealed the text:
 * two accounts can use the same browser, and "this belongs to the other
 * account" must not look like "this is damaged".
 *
 * Nothing here touches the database, so all of it runs under `node --test`
 * (scripts/at-rest.test.mjs).
 */
import { decryptContent, encryptContent } from './vault.js';

const KEY_ID_LENGTH = 16; // hex characters: enough to tell keys apart, no help in guessing one
const keyIds = new WeakMap();

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** A short name for a vault key. It is a hash, so it gives nothing away about the key. */
export async function keyIdOf(key) {
  if (!keyIds.has(key)) {
    const label = new TextEncoder().encode('documend-key-id');
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
    const input = new Uint8Array(label.length + raw.length);
    input.set(label);
    input.set(raw, label.length);
    const digest = await crypto.subtle.digest('SHA-256', input);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    keyIds.set(key, hex.slice(0, KEY_ID_LENGTH));
  }
  return keyIds.get(key);
}

/** How many characters of text a record holds, opened or not. */
export const textLength = (record) => record?.contentLength ?? record?.content?.length ?? 0;

/** Does this record still hold text anyone could read in the database? */
export const isPlain = (record) => Boolean(record?.content) && !record.sealed;

/** The fields that store `text` as it is. Undefined removes the field on an update. */
export const plainFields = (text) => ({ content: text ?? '', sealed: undefined, contentLength: undefined });

/** The fields that store `text` encrypted. Empty text has nothing to hide, so it stays plain. */
export async function sealFields(key, text) {
  if (!text) return plainFields('');
  const [{ iv, ciphertext }, keyId] = await Promise.all([encryptContent(key, text), keyIdOf(key)]);
  return { content: '', sealed: { v: 1, keyId, iv, ciphertext }, contentLength: text.length };
}

/** The text fields of a record exactly as stored, to copy them into another record unopened. */
export function copyFields(record) {
  if (!record?.sealed) return { content: record?.content ?? '' };
  return { content: '', sealed: record.sealed, contentLength: record.contentLength };
}

/** Was this record sealed by a different key than this one? */
export async function isForeign(key, record) {
  return Boolean(record?.sealed) && record.sealed.keyId !== (await keyIdOf(key));
}

/** The text of a record. Throws `other_account` or `unreadable`, with a message for the reader. */
export async function openText(key, record) {
  if (!record?.sealed) return record?.content ?? '';
  if (await isForeign(key, record)) {
    throw coded('other_account', 'This document was locked by another account. Sign in to that account to open it.');
  }
  try {
    return await decryptContent(key, record.sealed);
  } catch {
    throw coded('unreadable', 'This text could not be unlocked. The copy in this browser may be damaged.');
  }
}

/**
 * Seals every record that still holds plain text, one at a time.
 *
 * Safe to stop at any point. A record is replaced in a single database write,
 * so after a crash each one is either still plain or fully sealed, and the next
 * run picks up the plain ones. Two checks guard that write:
 *   - the sealed copy is opened again and compared before it is stored;
 *   - the store replaces a record only if its text is still the text that was
 *     read, so something typed in the meantime is never overwritten.
 *
 * `store` is { plainIds(), read(id), replace(id, expectedText, fields) };
 * `replace` answers whether it wrote. Returns how many records were sealed.
 */
export async function sealAll(key, store) {
  let count = 0;
  for (const id of await store.plainIds()) {
    const record = await store.read(id);
    if (!isPlain(record)) continue; // deleted, emptied or sealed since the list was made
    const fields = await sealFields(key, record.content);
    if ((await openText(key, fields)) !== record.content) {
      throw new Error('An encrypted copy did not open again, so the original was kept.');
    }
    if (await store.replace(id, record.content, fields)) count += 1;
  }
  return count;
}
