/**
 * accountKeys.js — the encryption behind sharing between accounts (S9).
 *
 *   - Every shared document gets its own random AES-256-GCM key. Its title and
 *     its text are sealed with that key.
 *   - Every account has one RSA-OAEP key pair. A document's key is locked once
 *     per person with their public key, so only they can unlock it.
 *   - The private half of the pair is sealed with the account's vault key
 *     before it is stored on the server, which is why both people need a sync
 *     password.
 *   - The owner's own copy of a document's key is sealed with the vault key too,
 *     not locked with the public key: anyone can lock something with a public
 *     key, so the server could have handed back a key of its own.
 *
 * This is separate from the Share page's key per document (storage/shareKeys.js):
 * those keys never leave one browser, and these follow the account.
 *
 * Nothing here touches the database or the network, so all of it runs under
 * `node --test` (scripts/account-share.test.mjs).
 */
import { toBase64, fromBase64 } from '../storage/base64.js';

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
const AES = { name: 'AES-GCM', length: 256 };
const IV_BYTES = 12;
const CODE_GROUPS = 6;

const enc = new TextEncoder();
/** Ties the private key to its public half, so the server cannot swap the half it can read. */
const privateLabel = (publicKey) => enc.encode(`documend-share:private-key:${publicKey}`);
/** Ties a sealed value to its place, so a title cannot be passed off as the text. */
const partLabel = (part) => enc.encode(`documend-share:${part}`);

const bytesOf = (base64) => new Uint8Array(fromBase64(base64));
const importPublic = (base64) => crypto.subtle.importKey('spki', fromBase64(base64), RSA, false, ['encrypt']);

async function seal(key, bytes, label) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label }, key, bytes);
  return { iv: toBase64(iv), ciphertext: toBase64(ciphertext) };
}

const open = (key, { iv, ciphertext }, label) =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytesOf(iv), additionalData: label }, key, fromBase64(ciphertext));

/** Seals a few bytes into one string: the iv, then what it sealed. `name` ties them to their place. */
export async function sealBytes(key, bytes, name) {
  const { iv, ciphertext } = await seal(key, bytes, partLabel(name));
  return toBase64(new Uint8Array([...bytesOf(iv), ...bytesOf(ciphertext)]));
}

export function openBytes(key, sealed, name) {
  const bytes = bytesOf(sealed);
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES), additionalData: partLabel(name) }, key, bytes.slice(IV_BYTES),
  );
}

/* ---- The account's key pair ---- */

/** A new key pair, in the shape the server stores: the private half is sealed with the vault key. */
export async function createAccountKey(vaultKey) {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true, // extractable, only so the private half can be sealed right below
    ['encrypt', 'decrypt'],
  );
  const publicKey = toBase64(await crypto.subtle.exportKey('spki', pair.publicKey));
  const sealed = await seal(vaultKey, await crypto.subtle.exportKey('pkcs8', pair.privateKey), privateLabel(publicKey));
  return {
    publicKey,
    privateIv: sealed.iv,
    privateKey: sealed.ciphertext,
  };
}

/** The usable private key. Throws when the vault key is not the one that sealed it, or the public key is not its pair. */
export async function openAccountKey(vaultKey, record) {
  const raw = await open(vaultKey, { iv: record.privateIv, ciphertext: record.privateKey }, privateLabel(record.publicKey));
  return crypto.subtle.importKey('pkcs8', raw, RSA, false, ['decrypt']);
}

/* ---- A document's key ---- */

export const createDocumentKey = () => crypto.subtle.generateKey(AES, true, ['encrypt', 'decrypt']);

/** Locks a document's key so only the owner of `publicKey` can unlock it. */
export async function lockFor(publicKey, documentKey) {
  const raw = await crypto.subtle.exportKey('raw', documentKey);
  return toBase64(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, await importPublic(publicKey), raw));
}

/** Reverses lockFor with this account's private key. */
export async function unlockDocumentKey(privateKey, wrappedKey) {
  const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, fromBase64(wrappedKey));
  return crypto.subtle.importKey('raw', raw, AES, true, ['encrypt', 'decrypt']);
}

/** A document's key sealed with another key. `name` is where that copy belongs. */
export const sealKey = async (key, documentKey, name) => sealBytes(key, await crypto.subtle.exportKey('raw', documentKey), name);

export const openKey = async (key, sealed, name) =>
  crypto.subtle.importKey('raw', await openBytes(key, sealed, name), AES, true, ['encrypt', 'decrypt']);

/** The owner's own copy of a document's key. */
export const sealOwnerKey = (vaultKey, docId, documentKey) => sealKey(vaultKey, documentKey, `owner-key:${docId}`);
export const openOwnerKey = (vaultKey, docId, ownerKey) => openKey(vaultKey, ownerKey, `owner-key:${docId}`);

/* ---- What it seals ---- */

/** `part` is 'title', 'text', or one comment's own name (see comments.js). */
export const sealPart = (documentKey, part, text) => seal(documentKey, enc.encode(text), partLabel(part));

export const openPart = async (documentKey, part, sealed) =>
  new TextDecoder().decode(await open(documentKey, sealed, partLabel(part)));

/* ---- Is it really their key? ---- */

/**
 * Six groups of five digits made from a public key: "48213 00972 …".
 *
 * The server hands out the public keys, so a dishonest one could hand out its
 * own and read what is shared. Reading this code to each other shows whether
 * that happened.
 */
export async function safetyCode(publicKey) {
  const digest = new DataView(await crypto.subtle.digest('SHA-256', fromBase64(publicKey)));
  return Array.from({ length: CODE_GROUPS }, (_, group) =>
    String(digest.getUint32(group * 4) % 100_000).padStart(5, '0')).join(' ');
}
