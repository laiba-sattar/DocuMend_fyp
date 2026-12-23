/**
 * linkedDoc.js — opening a shared document with a link, without an account (S9).
 *
 * The secret in the address opens everything here, in this browser
 * (share/linkKeys.js). Nothing is stored: the document is fetched again each
 * time, so the link's last day, or its owner, really ends it.
 */
import { api } from '../api/client';
import { sanitizeHtml } from '../storage/html.js';
import { openPart } from './accountKeys.js';
import { openLinkName, openSecret, secretFromText, unlockWithLink } from './linkKeys.js';

function problem(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** The document behind a link, ready to show. `by` is the name the link was made for. */
export async function openLinked(text) {
  const secret = secretFromText(text);
  if (!secret) throw problem('link_ended', 'This link is not complete. Copy the whole link and open it again.');
  const { key, token } = await openSecret(secret);
  const server = api.withLink(token);
  const { share } = await server.read();
  try {
    const documentKey = await unlockWithLink(key, share.wrappedKey);
    const [title, html, by] = await Promise.all([
      openPart(documentKey, 'title', share.title), openPart(documentKey, 'text', share.text), openLinkName(key, share.name),
    ]);
    const { owner, expiresAt, keyVersion, revision, commentRevision } = share;
    return { server, documentKey, title, html: sanitizeHtml(html), by, owner, expiresAt, keyVersion, revision, commentRevision };
  } catch {
    throw problem('share', 'This document could not be unlocked. Try again in a minute.');
  }
}
