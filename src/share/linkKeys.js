/**
 * linkKeys.js — the encryption behind a link to a shared document (S9).
 *
 * A link looks like https://…/read#9f86d081884c7d65… What stands after the "#"
 * is a random secret. A browser never sends that part of an address, so the
 * server does not see it. Two things are made from it:
 *
 *   key     locks the document's key, and the name of the person the link is for
 *   token   shows the server that somebody has the link; it only keeps a hash
 *
 * Neither can be worked back to the secret or to the other one.
 *
 * The link holds a secret of its own and not the document's key, because that
 * key is replaced whenever somebody loses access. The owner's browser then
 * locks the new one for each link, and the links go on working. For that, and
 * to copy a link again later, the secret is also kept sealed with the vault key.
 *
 * Nothing here touches the database or the network, so all of it runs under
 * `node --test` (scripts/account-share.test.mjs).
 */
import { toBase64 } from '../storage/base64.js';
import { openBytes, openKey, openPart, sealBytes, sealKey, sealPart } from './accountKeys.js';

export const MAX_NAME = 60;
const SECRET_BYTES = 16;
const NAME = 'link-name';
const KEY = 'link-key';
const secretOf = (docId) => `link-secret:${docId}`;

const enc = new TextEncoder();
const derive = async (secret, purpose) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(`documend-link:${purpose}`) },
  await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']),
  256,
));

export const newSecret = () => crypto.getRandomValues(new Uint8Array(SECRET_BYTES));

/** The secret as it stands in an address, and back again. Null for anything that is not one. */
export const secretToText = (secret) => Array.from(secret, (byte) => byte.toString(16).padStart(2, '0')).join('');
export const secretFromText = (text) =>
  (/^[0-9a-f]{32}$/i.test(text) ? Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16)) : null);

/** What a secret opens: { key, token }. */
export async function openSecret(secret) {
  const [key, token] = await Promise.all([derive(secret, 'key'), derive(secret, 'token')]);
  return { key: await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']), token: toBase64(token) };
}

/** A new link, in the shape the server stores. */
export async function createLinkRecord(vaultKey, docId, documentKey, name) {
  const secret = newSecret();
  const { key, token } = await openSecret(secret);
  return {
    tokenHash: toBase64(await crypto.subtle.digest('SHA-256', enc.encode(token))),
    wrappedKey: await lockForLink(key, documentKey),
    secret: await sealBytes(vaultKey, secret, secretOf(docId)),
    name: await sealPart(key, NAME, name.trim().slice(0, MAX_NAME)),
  };
}

/** For the owner: the secret in a link this account made earlier. */
export const openLinkSecret = async (vaultKey, docId, sealed) => new Uint8Array(await openBytes(vaultKey, sealed, secretOf(docId)));

export const lockForLink = (key, documentKey) => sealKey(key, documentKey, KEY);
export const unlockWithLink = (key, wrappedKey) => openKey(key, wrappedKey, KEY);
export const openLinkName = async (key, sealed) => (await openPart(key, NAME, sealed)).slice(0, MAX_NAME);
