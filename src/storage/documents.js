/**
 * documents.js — every read and write of a document goes through here.
 *
 * Pages never touch db.documents directly. Text is encrypted on the way in and
 * decrypted on the way out (atRest.js), so a page only ever sees plain text
 * from getDocument. The lists hand out records as stored: use textLength() for
 * a size, never `content`, which is empty once a document is encrypted.
 */
import { db, newId } from './db';
import { requestPersistentStorage } from './quota';
import { queueDelete, queueUpsert } from '../sync/metadata';
import { queueBlobDelete, queueBlobUpload } from '../sync/blobs';
import { queueSharedCopy } from '../share/sharedDocs';
import { assertCanCreateDocument } from '../plans/limits';
import { ensureUnlocked, fieldsFor, openRecord } from './atRest';
import { getVaultKey } from './vaultSession';
import { accountId, isMine, mineOf } from './owner';
import { announceSaved } from './tabs';

/** The Create document screen asks for a type; My documents filters by category. */
const CATEGORY_BY_TYPE = {
  Thesis: 'Academic',
  'Research paper': 'Researcher',
  Legal: 'Legal',
  Report: 'Corporate',
  Other: 'Draft',
};

/**
 * The types a document can be, in the order they are offered.
 *
 * One list, exported, because three screens need it: "Create document", the
 * Settings page, and the editor's own type picker. When it lived in each of
 * them separately, a type added in one place was a type the engine had no
 * template for in another.
 */
export const DOCUMENT_TYPES = Object.keys(CATEGORY_BY_TYPE);

const TINTS = ['saffron', 'sage', 'coral', 'lavender', 'sky', 'gold'];

export async function createDocument({
  title,
  type = 'Other',
  folderId = 'root',
  checks = [],
  /**
   * 'created' — started here on a blank page.
   * 'imported' — brought in from a file on the device.
   * The library separates the two, and nothing else could tell them apart:
   * an imported .docx and a new document looked identical in the record.
   */
  source = 'created',
}) {
  // The plan's document limit is real, and this is where it is real. Throws a
  // message meant to be shown to the reader (see plans/limits.js).
  await assertCanCreateDocument();
  // Asked now rather than at the first save, so an import cannot leave an
  // empty document behind when the reader decides not to unlock.
  await ensureUnlocked();

  const now = Date.now();
  const doc = {
    id: newId(),
    title: title.trim(),
    type,
    category: CATEGORY_BY_TYPE[type] ?? 'Draft',
    folderId,
    checks, // no longer asked for; kept because older documents have it
    tint: TINTS[Math.floor(Math.random() * TINTS.length)],
    format: 'DOCX',
    source,
    content: '', // HTML from the Tiptap editor
    wordCount: 0,
    status: 'draft',
    syncStatus: 'local',
    ownerId: accountId(), // nobody else who uses this browser sees it (owner.js)
    createdAt: now,
    updatedAt: now,
  };
  await db.documents.add(doc);
  requestPersistentStorage(); // ask the browser to keep our data; no need to wait
  queueUpsert(doc.id); // the account should know this document exists
  return doc;
}

/**
 * One document with its text. When the text is locked this asks for the sync
 * password, and throws `vault_locked` if it is not given.
 */
export async function getDocument(id) {
  const record = await db.documents.get(id);
  return isMine(record) ? openRecord(record) : undefined;
}

/** Is this document here? Needs no password. */
export async function hasDocument(id) {
  return isMine(await db.documents.get(id));
}

/** This account's documents, newest first, without opening any text. */
export async function listDocuments() {
  return mineOf(await db.documents.orderBy('updatedAt').reverse().toArray());
}

/**
 * Text saves of one document run one after the other. Encrypting takes a
 * moment and not always the same moment, so without this an older save could
 * finish after a newer one and win.
 */
const saving = new Map();
function inOrder(id, save) {
  const mine = (saving.get(id) ?? Promise.resolve()).then(save, save);
  saving.set(id, mine);
  const done = () => { if (saving.get(id) === mine) saving.delete(id); };
  mine.then(done, done);
  return mine;
}

/** Saves changes. `ask: false` fails with `vault_locked` instead of asking for the password. */
export async function updateDocument(id, changes, { ask = true } = {}) {
  const updatedAt = Date.now();
  const { content, ...rest } = changes;
  let result;
  if ('content' in changes) {
    // Taken before anything is awaited: signing out saves the open document
    // and forgets the key in the same breath.
    const key = getVaultKey();
    result = await inOrder(id, async () => {
      const fields = await fieldsFor(content ?? '', await db.documents.get(id), { key, ask });
      return db.documents.update(id, { ...rest, ...fields, updatedAt });
    });
  } else {
    result = await db.documents.update(id, { ...rest, updatedAt });
  }
  // Autosave calls this every few seconds. queueUpsert only leaves one row per
  // document, and the queue is drained on a debounce, so a long writing
  // session is still one small request every couple of seconds at most.
  queueUpsert(id);
  if ('content' in changes) {
    queueBlobUpload(id);
    announceSaved(id);
  }
  if ('content' in changes || 'title' in changes) queueSharedCopy(id);
  return result;
}

/** Gives the document a new title. The account is told through updateDocument. */
export async function renameDocument(id, title) {
  const clean = (title ?? '').trim();
  if (!clean) throw new Error('A document needs a name.');
  return updateDocument(id, { title: clean });
}

/**
 * Changes what kind of document this is — Thesis, Report, Legal…
 *
 * This is the one thing that decides which template the structure checks
 * measure the document against, and until now it could only be chosen on the
 * screen that created the document. An imported file never passed through
 * that screen, so every imported thesis arrived as "Other" — the one type
 * with no template — and its structure checks sat there doing nothing, with
 * no way to say so and no way to fix it.
 *
 * The category moves with it, so My documents keeps filing the document under
 * the right chip.
 */
export function setDocumentType(id, type) {
  return updateDocument(id, { type, category: CATEGORY_BY_TYPE[type] ?? 'Draft' });
}

/**
 * The citation styles the reference list can be checked against.
 *
 * The choice belongs to the document, not to the reader or the account: one
 * thesis is in APA, the paper written next to it is in IEEE. It is stored on
 * the device with the document and never sent to the account, which is only
 * told a title, a type, a word count and a date.
 */
export const CITATION_STYLES = ['APA', 'MLA', 'IEEE'];

/**
 * Chooses the citation style the open document is checked against, or clears
 * it with an empty string. With none chosen the reference list is still read
 * for the checks that need no style (a missing year, an uncited entry).
 */
export function setDocumentCitationStyle(id, style) {
  return updateDocument(id, { citationStyle: CITATION_STYLES.includes(style) ? style : '' });
}

/**
 * Records what the engine found, so the library can say it.
 *
 * `issueCount` was read by My documents and written by nobody: the editor knew
 * the number and the record never heard it, so the "Issues found" tile summed
 * a field that did not exist and showed a confident nought.
 *
 * `issuesCheckedAt` matters as much as the count. Without it there is no way
 * to tell a document with no problems from one nobody has opened, and both
 * would read "0 issues" — the same wrong answer the tile gave before, only
 * better dressed.
 *
 * Like the status above, this does not touch `updatedAt`: being read is not
 * being edited.
 */
export async function setDocumentIssues(id, count, kinds = {}) {
  const result = await db.documents.update(id, {
    issueCount: count,
    // What kind of trouble, not just how much. The document picker has four
    // badge designs — a contradiction is not a missing section — and without
    // this it could only ever draw the fifth, "not checked yet".
    issueKinds: {
      contradiction: kinds.contradiction ?? 0,
      redundancy: kinds.redundancy ?? 0,
      structure: kinds.structure ?? 0,
    },
    issuesCheckedAt: Date.now(),
  });
  queueUpsert(id);
  return result;
}

/**
 * Marks a document finished, or puts it back to work.
 *
 * `status` was written once, as 'draft', and never written again, because
 * nothing in the app could change it. Everything downstream was therefore
 * pinned: the dashboard's "Documents finished" ring could only read 0%, its
 * Filter had a "Done" stop that matched nothing, and "Drafts in progress"
 * always equalled the total. Four numbers that looked computed — and were,
 * from a field no hand could reach.
 *
 * Note what this does NOT do: bump `updatedAt`. Finishing a document is not
 * editing it, and "Last edited 2 minutes ago" for a document you only ticked
 * would be exactly the kind of small lie the rest of this work is removing.
 * So the write goes straight to the row, and the account is told separately.
 */
export async function setDocumentStatus(id, status) {
  const result = await db.documents.update(id, { status });
  queueUpsert(id);
  return result;
}

/**
 * Makes a copy of a document, content and all.
 *
 * The copy is a new document in every way that matters: its own id, its own
 * version history, its own row in the account's list. Only the words are
 * shared, and only as they stand right now — editing the copy never touches
 * the original. The plan's document limit applies, because a copy takes a
 * slot like anything else.
 */
export async function duplicateDocument(id) {
  const original = await getDocument(id);
  if (!original) throw new Error('That document is no longer here.');

  const title = await nextCopyTitle(original.title);
  const copy = await createDocument({
    title,
    type: original.type,
    folderId: original.folderId,
    checks: original.checks ?? [],
    source: original.source ?? 'created',
  });
  await updateDocument(copy.id, {
    content: original.content ?? '',
    wordCount: original.wordCount ?? 0,
    format: original.format ?? 'DOCX',
    tint: original.tint,
    citationStyle: original.citationStyle ?? '',
  });
  return { ...copy, title };
}

/**
 * "Chapter one" → "Chapter one (copy)" → "Chapter one (copy 2)".
 *
 * It looks at the titles already in use, so copying the same document twice
 * gives two documents you can tell apart. Copying a copy starts from the
 * original's name rather than stacking "(copy) (copy)".
 */
async function nextCopyTitle(title) {
  const base = (title ?? 'Untitled').replace(/\s*\(copy(?: \d+)?\)$/i, '').trim() || 'Untitled';
  const taken = new Set((await listDocuments()).map((doc) => doc.title));
  if (!taken.has(`${base} (copy)`)) return `${base} (copy)`;
  let number = 2;
  while (taken.has(`${base} (copy ${number})`)) number += 1;
  return `${base} (copy ${number})`;
}

/** Removes the document and all of its saved versions together. */
export async function deleteDocument(id) {
  await db.transaction('rw', db.documents, db.versions, db.shares, async () => {
    await db.versions.where('docId').equals(id).delete();
    await db.documents.delete(id);
    await db.shares.delete(id);
  });
  queueDelete(id); // other devices need to hear that it went; the server also stops sharing it
  queueBlobDelete(id);
}
