/**
 * sharedDocs.js — documents shared between accounts (S9).
 *
 * The owner's side. The document itself stays where it always was, in the
 * owner's browser. What others read is a copy on the server, sealed with a key
 * made for that document (share/accountKeys.js). This file keeps the two in
 * step:
 *   - a saved change goes up a few seconds later, while the vault is open;
 *   - a change made by someone who may edit comes down. It replaces the
 *     owner's text, and the text it replaces is kept in Version history first.
 * If both sides changed, nothing happens by itself: the editor shows a note and
 * the owner decides when to load the other text.
 *
 * The reader's side. A document somebody shares with this account is opened
 * from the server each time and never stored here, so that "stop sharing"
 * really ends it.
 *
 * `db.shares` has one row per document this account shares:
 *   revision       the server's revision this browser's text is based on, or
 *                  null when that is not known yet
 *   hash           fingerprint of the title and text both sides had then
 *   receivedHash   the same, when that text came from somebody else
 *   remoteRevision, remoteBy   the newest one on the server, and who made it
 *   pending        when the text here last changed, until that is sent; or 0
 *   links          the links that open it without an account, their secrets sealed
 *   comments, commentRevision   how many there are, and the number that goes up
 *                  with each change to them
 */
import { db, newId } from '../storage/db';
import { api, cachedUser } from '../api/client';
import { currentKey, messageFor } from '../storage/atRest';
import { peekVaultKey, subscribeVaultKey } from '../storage/vaultSession';
import { copyFields, isForeign, openText, sealFields, textLength } from '../storage/textSeal.js';
import { sanitizeHtml, wordsInHtml } from '../storage/html.js';
import { logEvent } from '../storage/auditLog';
import { queueUpsert } from '../sync/metadata';
import { queueBlobUpload } from '../sync/blobs';
import { whileClosed } from '../storage/openLock';
import {
  createAccountKey, createDocumentKey, lockFor, openAccountKey, openOwnerKey, openPart, safetyCode, sealOwnerKey,
  sealPart, unlockDocumentKey,
} from './accountKeys.js';
import { resealComments } from './comments.js';
import { createLinkRecord, lockForLink, openLinkName, openLinkSecret, openSecret, secretToText } from './linkKeys.js';

const SEND_AFTER_MS = 4000;
const CHECK_EVERY_MS = 60 * 1000;
const KEEP_RECEIVED_EVERY_MS = 10 * 60 * 1000; // like the editor's own automatic versions

const me = () => cachedUser()?.id ?? null;

async function fingerprint(title, html) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${title}\n${html}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** What to tell the reader. The server's own messages are written for them too. */
export const shareMessage = (error, fallback) =>
  (error?.name === 'ApiError' || ['share', 'link_ended'].includes(error?.code) ? error.message : messageFor(error, fallback));

/* ---------------------------------------------------------------------------
   This account's key pair
   ------------------------------------------------------------------------- */

let opened = null; // { vaultKey, record, privateKey }: opening it once per unlock is enough
subscribeVaultKey(() => { if (!peekVaultKey()) opened = null; }); // locked means locked

async function openedWith(vaultKey, record) {
  opened = { vaultKey, record, privateKey: await openAccountKey(vaultKey, record) };
  return opened;
}

/** The key pair, opened, or null when this account has none yet. Asks for the sync password when locked. */
async function accountKey({ ask = true } = {}) {
  const vaultKey = await currentKey({ ask });
  if (opened?.vaultKey === vaultKey) return opened;
  try {
    return await openedWith(vaultKey, (await api.getSharingKey()).key);
  } catch (error) {
    if (error?.code === 'no_key') return null;
    throw error;
  }
}

async function ensureAccountKey({ discoverable = false } = {}) {
  const existing = await accountKey();
  if (existing) return existing;
  const vaultKey = await currentKey();
  const record = { ...await createAccountKey(vaultKey), discoverable };
  try {
    await api.createSharingKey(record);
  } catch (error) {
    if (error?.code !== 'key_exists') throw error;
    return accountKey(); // another device made one a moment ago
  }
  return openedWith(vaultKey, record);
}

/** Settings: can others find this account by email, and the code they can compare. */
export async function receiving() {
  const key = await accountKey();
  return { on: Boolean(key?.record.discoverable), code: key ? await safetyCode(key.record.publicKey) : null };
}

export async function setReceiving(on) {
  const key = await ensureAccountKey({ discoverable: on });
  if (key.record.discoverable !== on) {
    await api.setDiscoverable(on);
    key.record = { ...key.record, discoverable: on };
  }
  return receiving();
}

/* ---------------------------------------------------------------------------
   The owner's side: one thing at a time
   ------------------------------------------------------------------------- */

/** Every tab of this browser takes turns, so two of them never send or replace the same text at once. */
const inTurn = (work) => (navigator.locks ? navigator.locks.request('documend-shares', work) : work());

export const isBehind = (row) => Boolean(row) && row.remoteRevision !== row.revision;

/** The row for a document this account shares, or undefined. */
export async function getShare(docId) {
  const row = docId ? await db.shares.get(docId) : undefined;
  return row?.userId === me() ? { links: [], ...row } : undefined; // a row from before there were links has none
}

/** This browser's copy, opened: { doc, html, hash }. Null when there is nothing this account can open. */
async function localCopy(docId) {
  const key = peekVaultKey();
  const doc = await db.documents.get(docId);
  if (!key || !doc || await isForeign(key, doc)) return null;
  const html = await openText(key, doc);
  return { doc, html, hash: await fingerprint(doc.title, html) };
}

/** The key of a document this account shares. */
const keyOf = async ({ docId, ownerKey }) => openOwnerKey(await currentKey({ ask: false }), docId, ownerKey);

async function remoteCopy(row) {
  const { share } = await api.getShare(row.shareId);
  const documentKey = await keyOf({ docId: row.docId, ownerKey: share.wrappedKey });
  const [title, html] = await Promise.all([openPart(documentKey, 'title', share.title), openPart(documentKey, 'text', share.text)]);
  return { share, title, html };
}

const sealBoth = async (documentKey, title, html) => {
  const [sealedTitle, sealedText] = await Promise.all([sealPart(documentKey, 'title', title), sealPart(documentKey, 'text', html)]);
  return { title: sealedTitle, text: sealedText };
};

/** Saves the text that is about to be replaced as a version. */
async function keepVersion(doc, who) {
  const existing = await db.versions.where('docId').equals(doc.id).toArray();
  await db.versions.add({
    id: newId(),
    docId: doc.id,
    number: existing.reduce((max, version) => Math.max(max, version.number ?? 0), 0) + 1,
    kind: 'auto',
    label: `Before the change by ${who}`,
    note: '',
    ...copyFields(doc),
    wordCount: doc.wordCount ?? 0,
    createdAt: Date.now(),
  });
}

/** Puts the shared copy's text in place of the text here. */
async function takeRemote(row, local, { share, html: received }) {
  const html = sanitizeHtml(received); // written in somebody else's browser
  const { doc } = local;
  if (html !== local.html) {
    const who = row.remoteBy ?? 'another device';
    // Someone typing for an hour sends a change every few seconds. Their own
    // steps are kept as often as the editor keeps ours; our text, always.
    const last = (await db.versions.where('docId').equals(doc.id).sortBy('createdAt')).at(-1);
    const isOurs = local.hash !== row.receivedHash;
    if (textLength(doc) && (isOurs || Date.now() - (last?.createdAt ?? 0) >= KEEP_RECEIVED_EVERY_MS)) await keepVersion(doc, who);
    await db.documents.update(doc.id, {
      ...await sealFields(peekVaultKey(), html),
      wordCount: wordsInHtml(html),
      updatedAt: Date.now(),
    });
    queueUpsert(doc.id);
    queueBlobUpload(doc.id);
    if (isOurs) logEvent('shared-edit', { docId: doc.id });
  }
  const hash = await fingerprint(doc.title, html);
  await db.shares.update(doc.id, {
    revision: share.revision, remoteRevision: share.revision, hash, receivedHash: hash, pending: 0,
  });
}

/** Sends the text here, when it differs from what was last sent. */
async function send(row) {
  const local = await localCopy(row.docId);
  if (!local) return;
  const sent = { problem: null };
  if (local.hash !== row.hash) {
    const documentKey = await keyOf(row);
    const { revision } = await api.saveShare(row.shareId, {
      expectedRevision: row.revision,
      keyVersion: row.keyVersion,
      ...await sealBoth(documentKey, local.doc.title, local.html),
    });
    Object.assign(sent, { revision, remoteRevision: revision, remoteBy: null, hash: local.hash, receivedHash: null });
  }
  await db.shares.where('docId').equals(row.docId).modify((now) => {
    Object.assign(now, sent);
    if (now.pending === row.pending) now.pending = 0; // unless something was typed meanwhile
  });
}

/** A new key for the document, after someone was removed: the old one may still be on their computer. */
async function replaceKey(row) {
  if (row.people.some((person) => person.keyChanged)) return; // the panel asks the owner to look at it
  const { share, title, html } = await remoteCopy(row);
  const { comments } = row.comments ? await api.commentsOn(row.shareId).list() : { comments: [] };
  const oldKey = await keyOf({ docId: row.docId, ownerKey: share.wrappedKey });
  const documentKey = await createDocumentKey();
  const vaultKey = await currentKey({ ask: false });
  // One that does not open goes back as null: a damaged link can never stop the key from being replaced.
  const lockLink = ({ secret }) => openLinkSecret(vaultKey, row.docId, secret).then(openSecret)
    .then(({ key }) => lockForLink(key, documentKey)).catch(() => null);
  await api.rekeyShare(row.shareId, {
    expectedRevision: share.revision,
    keyVersion: share.keyVersion,
    ownerKey: await sealOwnerKey(vaultKey, row.docId, documentKey),
    ...await sealBoth(documentKey, title, html),
    people: await Promise.all(row.people.map(async ({ id, publicKey }) => ({ id, wrappedKey: await lockFor(publicKey, documentKey) }))),
    links: await Promise.all(row.links.map(async (link) => ({ id: link.id, wrappedKey: await lockLink(link) }))),
    comments: await resealComments(oldKey, documentKey, comments),
  });
}

/** Brings `db.shares` in line with what the server says. */
async function readList() {
  const userId = me();
  const { shares } = await api.mySharedDocuments();
  const known = new Map((await db.shares.toArray()).filter((row) => row.userId === userId).map((row) => [row.docId, row]));
  for (const share of shares) {
    const before = known.get(share.docId);
    known.delete(share.docId);
    const same = before?.shareId === share.id ? before : null;
    const people = await Promise.all(share.people.map(async (person) => {
      // The code seen the first time is remembered. Keys are made once and
      // never replaced, so a different one later is worth stopping for.
      const code = person.publicKey ? await safetyCode(person.publicKey) : null;
      const first = same?.people.find((entry) => entry.id === person.id)?.code ?? code;
      return { ...person, code: first, keyChanged: code !== first };
    }));
    const fromServer = {
      ownerKey: share.ownerKey,
      keyVersion: share.keyVersion,
      rekeyNeeded: share.rekeyNeeded,
      remoteRevision: share.revision,
      remoteBy: share.updatedBy,
      comments: share.comments,
      commentRevision: share.commentRevision,
      people,
      links: share.links ?? [], // missing for the minute in which the site is newer than the server
    };
    // Updated field by field: the editor may be setting `pending` right now.
    if (same) await db.shares.update(share.docId, fromServer);
    else await db.shares.put({ docId: share.docId, userId, shareId: share.id, revision: null, hash: null, receivedHash: null, pending: 0, problem: null, ...fromServer });
  }
  await db.shares.bulkDelete([...known.keys()]); // ended on another device
}

const compared = new Map(); // document → the two texts last compared, so a big one is not downloaded every minute

/** One document's turn: learn, collect, replace the key, send. */
async function settle(docId) {
  let row = await getShare(docId);
  if (!row) return;

  // The same text may be here already: it came through sync, or this browser
  // only now hears that the document is shared. Then nothing was missed.
  if (isBehind(row)) {
    const local = await localCopy(docId);
    const pair = `${row.remoteRevision} ${local?.hash}`;
    if (local && local.hash !== row.hash && compared.get(docId) !== pair) {
      const { share, title, html } = await remoteCopy(row);
      compared.set(docId, pair);
      if (html === local.html) {
        await db.shares.update(docId, { revision: share.revision, remoteRevision: share.revision, hash: await fingerprint(title, html) });
        row = await getShare(docId);
      }
    }
  }

  // Someone changed it and nothing was written here: take it, unless it is on screen.
  if (isBehind(row) && row.hash && await whileClosed(docId, () => true) && (await localCopy(docId))?.hash === row.hash) {
    const remote = await remoteCopy(row); // fetched first, so opening the document never waits for the network
    await whileClosed(docId, async () => {
      const local = await localCopy(docId);
      if (local?.hash === row.hash) await takeRemote(row, local, remote);
    });
    row = await getShare(docId);
  }

  if (!isBehind(row) && !row.people.length && !row.links.length && !row.comments) {
    await api.endShare(row.shareId); // the last person is gone, and so is the reason to keep a copy
    await db.shares.delete(docId);
    return;
  }
  if (row.rekeyNeeded) {
    await replaceKey(row);
    await readList();
    row = await getShare(docId);
  }
  if (row?.pending && !isBehind(row) && !row.rekeyNeeded) await send(row);
}

const isUnreachable = (error) => !error?.status || error.status === 401 || error.status >= 500;

/** Everything there is to do, for every shared document. Stops when the server cannot be reached. */
async function settleAll() {
  if (!me() || !peekVaultKey()) return;
  await readList();
  for (const { docId } of (await db.shares.toArray()).filter((row) => row.userId === me())) {
    try {
      await settle(docId);
    } catch (error) {
      if (error?.code === 'too_big') {
        await db.shares.update(docId, { problem: error.message, pending: 0 });
      } else if (error?.status === 409 || error?.status === 404) {
        await readList(); // it moved on while this was being prepared; the next round picks it up
        scheduleRound();
      } else if (error?.name === 'ApiError' && isUnreachable(error)) {
        throw error;
      } else {
        console.error('[share] one document was skipped:', error?.message);
      }
    }
  }
}

/* ---------------------------------------------------------------------------
   When it runs
   ------------------------------------------------------------------------- */

let sendTimer = null;
let checkTimer = null;

/** Never throws: whatever could not be done now is done in a later round. */
const round = () => inTurn(settleAll).catch(() => {});

function scheduleRound() {
  if (sendTimer) return;
  sendTimer = window.setTimeout(() => { sendTimer = null; round(); }, SEND_AFTER_MS);
}

async function checkNow() {
  if (document.visibilityState === 'visible' && await db.shares.count()) round();
}

/** Remember that this document changed. Does nothing for a document that is not shared. */
export async function queueSharedCopy(docId) {
  const count = await db.shares.update(docId, { pending: Date.now(), problem: null }).catch(() => 0);
  if (count) scheduleRound();
}

/** Called once the vault is open. */
export function startSharing() {
  round();
  if (checkTimer) return;
  checkTimer = window.setInterval(checkNow, CHECK_EVERY_MS);
  window.addEventListener('online', checkNow);
  document.addEventListener('visibilitychange', checkNow);
}

/** Called on sign-out. */
export function stopSharing() {
  opened = null;
  window.clearInterval(checkTimer);
  window.clearTimeout(sendTimer);
  checkTimer = null;
  sendTimer = null;
  window.removeEventListener('online', checkNow);
  document.removeEventListener('visibilitychange', checkNow);
}

/* ---------------------------------------------------------------------------
   What the owner can do
   ------------------------------------------------------------------------- */

/** Looks at the server now, for a document that was just opened. Quiet when offline or locked. */
export const checkShare = (docId) => getShare(docId).then((row) => (row ? round() : undefined));

/** Finds the person behind an address: { email, publicKey, code }. */
export async function findPerson(email) {
  await currentKey(); // asked now, not after the address was typed and checked
  const person = await api.lookUpReceiver(email.trim());
  return { ...person, code: await safetyCode(person.publicKey) };
}

/**
 * Gives one more person or link access, to a new shared copy when there is
 * none yet. `lock(documentKey)` answers what they need: { person } or { link }.
 */
async function giveAccess(docId, lock) {
  const vaultKey = await currentKey();
  await readList();
  let row = await getShare(docId);
  if (row?.rekeyNeeded) {
    await replaceKey(row);
    await readList();
    row = await getShare(docId);
  }
  if (row) {
    const { person, link } = await lock(await keyOf(row));
    const { shareId, keyVersion } = row;
    if (person) await api.addSharePerson(shareId, { ...person, keyVersion });
    else await api.addShareLink(shareId, { ...link, keyVersion });
  } else {
    const local = await localCopy(docId);
    if (!local) throw coded('share', 'This document could not be opened, so it was not shared.');
    const documentKey = await createDocumentKey();
    const { share } = await api.createShare({
      docId,
      ownerKey: await sealOwnerKey(vaultKey, docId, documentKey),
      ...await sealBoth(documentKey, local.doc.title, local.html),
      ...await lock(documentKey),
    });
    await readList();
    await db.shares.update(docId, { revision: share.revision, hash: local.hash });
  }
  await readList();
}

/** Shares a document with someone findPerson found. */
export const shareWith = (docId, { email, publicKey, code }, permission) => inTurn(async () => {
  await giveAccess(docId, async (documentKey) => ({ person: { email, permission, wrappedKey: await lockFor(publicKey, documentKey) } }));
  logEvent('share', { docId, detail: 'DocuMend account' });
  // The code to remember is the one that was on screen, not one the server sends afterwards.
  await db.shares.where('docId').equals(docId).modify((now) => {
    const person = now.people.find((entry) => entry.email === email);
    if (person) Object.assign(person, { code, keyChanged: person.code !== code });
  });
});

export const setPermission = (docId, personId, permission) => inTurn(async () => {
  await api.setSharePermission((await getShare(docId)).shareId, personId, permission);
  await readList();
});

async function afterRemoving(docId) {
  logEvent('unshare', { docId });
  await readList();
  // The access is over already; a failure from here on is put right by a later round.
  await settle(docId).then(readList).catch(scheduleRound);
}

/** Ends one person's access at once, then replaces the document's key. */
export const removePerson = (docId, personId) => inTurn(async () => {
  await api.removeSharePerson((await getShare(docId)).shareId, personId);
  await afterRemoving(docId);
});

/** Makes a link that opens the document without an account, for `days` days. */
export const createLink = (docId, { name, days }) => inTurn(async () => {
  const vaultKey = await currentKey();
  await giveAccess(docId, async (documentKey) => ({ link: { ...await createLinkRecord(vaultKey, docId, documentKey, name), days } }));
  logEvent('share', { docId, detail: 'link' });
});

/** Ends a link at once, then replaces the document's key. */
export const removeLink = (docId, linkId) => inTurn(async () => {
  await api.removeShareLink((await getShare(docId)).shareId, linkId);
  await afterRemoving(docId);
});

/** The links that still open the document. */
export const workingLinks = (row) => (row?.links ?? []).filter(({ expiresAt }) => new Date(expiresAt) > Date.now());

/** The links of a document, opened: who each is for, and its address. Both are null for one that cannot be opened. */
export async function readLinks(row) {
  const vaultKey = peekVaultKey();
  const working = workingLinks(row);
  return Promise.all(row.links.map(async (link) => {
    const about = { id: link.id, expiresAt: link.expiresAt, expired: !working.includes(link) };
    try {
      const secret = await openLinkSecret(vaultKey, row.docId, link.secret);
      const { key } = await openSecret(secret);
      return { ...about, name: await openLinkName(key, link.name), address: `${window.location.origin}/read#${secretToText(secret)}` };
    } catch {
      return { ...about, name: null, address: null };
    }
  }));
}

/** The key that opens a document's comments, for its owner. The list is read again when the key was replaced since. */
export async function ownerKeyFor(docId, version) {
  let row = await getShare(docId);
  if (row?.keyVersion !== version) {
    await inTurn(readList);
    row = await getShare(docId);
  }
  const vaultKey = peekVaultKey();
  if (!row || !vaultKey) throw coded('share', 'This document is not shared any more.');
  return openOwnerKey(vaultKey, docId, row.ownerKey);
}

/** Ends a share that nobody is on any more, together with the comments that kept it. */
export const deleteComments = (docId) => inTurn(async () => {
  const row = await getShare(docId);
  if (!row) return;
  await api.endShare(row.shareId, { withComments: true });
  await db.shares.delete(docId);
});

/** The editor's "Load it" button: the other text replaces the one here, which is kept as a version. */
export const loadChange = (docId) => inTurn(async () => {
  await currentKey();
  await readList();
  const row = await getShare(docId);
  const local = await localCopy(docId);
  if (!row || !local) throw coded('share', 'This document is not shared any more. Nothing was changed.');
  await takeRemote(row, local, await remoteCopy(row));
});

/* ---------------------------------------------------------------------------
   The reader's side
   ------------------------------------------------------------------------- */

/** What others share with this account, newest change first. Titles are opened here; `title` is null when one cannot be. */
export async function listSharedWithMe() {
  const key = await accountKey();
  if (!key) return [];
  const { shares } = await api.sharedWithMe();
  const rows = await Promise.all(shares.map(async ({ wrappedKey, title, ...share }) => ({
    ...share,
    title: await unlockDocumentKey(key.privateKey, wrappedKey).then((documentKey) => openPart(documentKey, 'title', title)).catch(() => null),
  })));
  return rows.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

/** Where someone reads it, or changes it. */
export const sharedAddress = (id, permission) =>
  `${permission === 'EDIT' ? '/editor?shared=' : '/shared?id='}${encodeURIComponent(id)}`;

/** One shared document, ready to show. It is not stored anywhere. Work in the background passes `ask: false`. */
export async function openShared(id, { ask = true } = {}) {
  const key = await accountKey({ ask });
  if (!key) throw coded('share', 'This document is not shared with you any more.');
  const { share } = await api.getShare(id);
  if (share.role === 'OWNER') throw coded('share', 'This is your own document. Open it from My documents.');
  try {
    const documentKey = await unlockDocumentKey(key.privateKey, share.wrappedKey);
    const [title, html] = await Promise.all([openPart(documentKey, 'title', share.title), openPart(documentKey, 'text', share.text)]);
    return { ...share, documentKey, title, html: sanitizeHtml(html), text: undefined };
  } catch {
    throw coded('share', 'This document could not be unlocked. Ask its owner to remove you and share it again.');
  }
}

/**
 * Saves a reader's change and answers the new revision. `over` is the revision
 * it replaces. Throws `revision_conflict` when somebody else saved first.
 */
export async function saveShared(shared, html, over = shared.revision) {
  const attempt = async ({ documentKey, keyVersion }) => api.saveShare(shared.id, {
    expectedRevision: over,
    keyVersion,
    text: await sealPart(documentKey, 'text', html),
  });
  try {
    return { ...shared, ...await attempt(shared) };
  } catch (error) {
    if (error?.code !== 'key_changed') throw error;
    // Someone else was removed, so there is a new key. The text is the same.
    const { documentKey, keyVersion } = await openShared(shared.id, { ask: false });
    return { ...shared, documentKey, keyVersion, ...await attempt({ documentKey, keyVersion }) };
  }
}

export const sharedStatus = (id) => api.shareStatus(id);

export const leaveShared = ({ id, personId }) => api.removeSharePerson(id, personId);
