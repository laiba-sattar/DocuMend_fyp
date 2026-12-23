/**
 * comments.js — what a comment on a shared document holds, and how it is
 * sealed (S9).
 *
 * A comment is not a mark in the text. Someone who may only read the document
 * can still comment on it, and the text stays the same to the letter. So a
 * comment carries the words it is about, with a few words from either side, and
 * is found again by them (share/commentPlaces.js).
 *
 * All of it is sealed with the document's own key, and tied to the comment's id
 * and thread: the server cannot put one comment's words in another's place.
 *
 * Nothing here touches the database or the network, so all of it runs under
 * `node --test` (scripts/account-share.test.mjs).
 */
import { openPart, sealPart } from './accountKeys.js';

export const MAX_COMMENT = 2000;
export const MAX_QUOTE = 300;
const MAX_AUTHOR = 60;
export const CONTEXT = 40; // characters kept from each side of the quote

const partOf = ({ id, parentId }) => `comment:${id}:${parentId ?? ''}`;
const words = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/**
 * A new comment, in the shape the server stores. `parentId` makes it a reply,
 * which needs no quote. `by` is the name of someone who writes through a link:
 * they have no account the server could take it from.
 */
export async function sealComment(documentKey, { id = crypto.randomUUID(), parentId, text, place = {}, by }) {
  const { quote, before, after } = place;
  const said = { text: words(text.trim(), MAX_COMMENT), ...(parentId ? {} : { quote, before, after }), ...(by ? { by } : {}) };
  return { id, ...(parentId ? { parentId } : {}), body: await sealPart(documentKey, partOf({ id, parentId }), JSON.stringify(said)) };
}

/** What it says: { text, quote, before, after, by }. Null when it cannot be opened. */
async function openComment(documentKey, comment) {
  try {
    const said = JSON.parse(await openPart(documentKey, partOf(comment), comment.body));
    // Written in somebody else's browser, so nothing about its shape is certain.
    if (typeof said?.text !== 'string') return null;
    return {
      text: words(said.text, MAX_COMMENT),
      quote: words(said.quote, MAX_QUOTE),
      before: words(said.before, CONTEXT),
      after: words(said.after, CONTEXT),
      by: words(said.by, MAX_AUTHOR),
    };
  } catch {
    return null;
  }
}

/** The server's list as threads, oldest first: each first comment with its `replies`. One that cannot be opened has `text: null`. */
export async function openThreads(documentKey, comments) {
  const opened = await Promise.all(comments.map(async ({ body, ...comment }) => ({
    ...comment, text: null, quote: '', before: '', after: '', by: '', ...await openComment(documentKey, { ...comment, body }),
  })));
  return opened
    .filter((comment) => !comment.parentId)
    .map((comment) => ({ ...comment, replies: opened.filter((reply) => reply.parentId === comment.id) }));
}

/**
 * Every comment sealed again, when the document gets a new key. One that the
 * old key does not open goes back as null, so that a damaged comment can never
 * stop the key from being replaced.
 */
export const resealComments = (oldKey, newKey, comments) => Promise.all(comments.map(async (comment) => {
  const said = await openPart(oldKey, partOf(comment), comment.body).catch(() => null);
  return { id: comment.id, body: said === null ? null : await sealPart(newKey, partOf(comment), said) };
}));
