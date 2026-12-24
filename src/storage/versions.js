/**
 * versions.js — saved copies of a document over time (PB-07).
 *
 * Two kinds:
 *   - "auto":   taken by the editor at most every 10 minutes while you write
 *   - "manual": a named snapshot you create on the Version history page
 *
 * Each version stores a full copy of the document's content, so restoring
 * one never depends on any other version. The text is encrypted whenever the
 * document's is (atRest.js): lists hand out versions unopened, and
 * getVersionText opens one.
 */
import { db, newId } from './db';
import { getDocument, hasDocument, listDocuments, updateDocument } from './documents';
import { openRecord } from './atRest';
import { copyFields, textLength } from './textSeal.js';
// How many automatic versions to keep per document is a plan limit now:
// 10 on Basic, 50 on Premium, 200 on Enterprise. Versions a writer saved by
// hand are never pruned, whatever the plan.
import { autoVersionsKept } from '../plans/limits';

const AUTO_EVERY_MS = 10 * 60 * 1000; // at most one auto version per 10 minutes

const versionsOf = (docId) => db.versions.where('docId').equals(docId).reverse().sortBy('createdAt');

/** The versions of one of this account's documents, newest first, without opening any text. */
export async function listVersions(docId) {
  if (!docId || !await hasDocument(docId)) return [];
  return versionsOf(docId);
}

/** The text of one version. Asks for the sync password when it is locked. */
export async function getVersionText(version) {
  return (await openRecord(version)).content;
}

/**
 * Copies the document as it is right now into a new version. Encrypted text is
 * copied as it stands, so this never needs the password.
 */
export async function createVersion(docId, { kind = 'manual', label = '', note = '' } = {}) {
  const doc = await db.documents.get(docId);
  if (!doc) throw new Error('Document not found');
  const existing = await db.versions.where('docId').equals(docId).toArray();
  const number = existing.reduce((max, v) => Math.max(max, v.number ?? 0), 0) + 1;
  const version = {
    id: newId(),
    docId,
    number, // shown as v1, v2, …
    kind,
    label: label.trim(),
    note: note.trim(),
    ...copyFields(doc),
    wordCount: doc.wordCount ?? 0,
    createdAt: Date.now(),
  };
  await db.versions.add(version);
  if (kind === 'auto') await pruneAutoVersions(docId);
  return version;
}

/** Called by the editor after each save; takes an auto version only when enough time has passed and the text changed. */
export async function maybeAutoVersion(docId) {
  const doc = await db.documents.get(docId);
  if (!textLength(doc)) return null;
  const [latest] = await versionsOf(docId);
  if (latest && Date.now() - latest.createdAt < AUTO_EVERY_MS) return null;
  if (latest && await sameText(latest, doc)) return null;
  return createVersion(docId, { kind: 'auto' });
}

/** Compares lengths first, so two texts are only opened when they could be equal. */
async function sameText(a, b) {
  if (textLength(a) !== textLength(b)) return false;
  try {
    const [first, second] = await Promise.all([a, b].map((record) => openRecord(record, { ask: false })));
    return first.content === second.content;
  } catch {
    return false; // locked: an extra version costs nothing, a missing one might
  }
}

/**
 * Puts an old version back as the document's current text.
 * The current text is saved as a version first, so a restore can always be undone.
 */
export async function restoreVersion(version) {
  const doc = await getDocument(version.docId);
  if (!doc) throw new Error('Document not found');
  const text = await getVersionText(version);
  if (doc.content !== text) {
    await createVersion(version.docId, { kind: 'auto', label: `Before restoring v${version.number}` });
  }
  await updateDocument(version.docId, { content: text, wordCount: version.wordCount });
}

export function deleteVersion(id) {
  return db.versions.delete(id);
}

/** Keeps only the newest autoVersionsKept() auto versions of one document. */
async function pruneAutoVersions(docId) {
  const autos = (await versionsOf(docId)).filter((v) => v.kind === 'auto');
  const extra = autos.slice(autoVersionsKept()).map((v) => v.id);
  if (extra.length) await db.versions.bulkDelete(extra);
}

/** Deletes this account's auto versions older than the given age; named snapshots stay. Returns how many were removed. */
export async function deleteOldAutoVersions(olderThanMs) {
  const cutoff = Date.now() - olderThanMs;
  const mine = new Set((await listDocuments()).map((doc) => doc.id));
  return db.versions.filter((v) => v.kind === 'auto' && v.createdAt < cutoff && mine.has(v.docId)).delete();
}
