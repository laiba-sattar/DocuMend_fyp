/**
 * owner.js — whose document or folder is this?
 *
 * Several people can use one browser, and it keeps the documents of all of
 * them in one database. A document and a folder therefore say which account
 * made them (`ownerId`), and every list, count, clean-up and encryption asks
 * here first. Nothing of another account is shown, sent, sealed or erased.
 *
 * Records from before 21 Dec 2026 name nobody. The account that has the
 * document in its list on the server gets it (sync/metadata.js); until that is
 * known, whoever is signed in sees it.
 */
import { cachedUser } from '../api/client';
import { db } from './db';

/** The owner of an old record when all we know is that it is not the account that asked. */
export const ANOTHER_ACCOUNT = 'another-account';

/** The id of the account signed in now, or null. */
export const accountId = () => cachedUser()?.id ?? null;

/**
 * Those of `records` that belong to the account signed in now. With nobody
 * signed in no page shows a list, but the last document may still be saving:
 * then nothing is held back.
 */
export function mineOf(records) {
  const id = accountId();
  return records.filter(({ ownerId }) => !id || !ownerId || ownerId === id);
}

export const isMine = (record) => Boolean(record) && mineOf([record]).length === 1;

/** Has nobody we know claimed this record yet? */
const unclaimed = ({ ownerId }) => !ownerId || ownerId === ANOTHER_ACCOUNT;

/** Notes the owner of old documents. Answers how many there were. */
export function claimDocuments(ids, ownerId) {
  return db.documents.where('id').anyOf(ids).filter(unclaimed).modify({ ownerId });
}

/**
 * The server knows no folders, so an old one goes to whoever has something in
 * it. An empty one stays everybody's.
 */
export async function claimFolders() {
  const folders = await db.folders.toArray();
  if (!folders.some(unclaimed)) return;
  const documents = await db.documents.toArray();
  for (let changed = true; changed;) {
    changed = false;
    for (const folder of folders.filter(unclaimed)) {
      const owners = [...documents.filter(({ folderId }) => folderId === folder.id), ...folders.filter(({ parentId }) => parentId === folder.id)]
        .map(({ ownerId }) => ownerId).filter(Boolean);
      const ownerId = owners.find((id) => id !== ANOTHER_ACCOUNT) ?? owners[0];
      if (!ownerId || ownerId === folder.ownerId) continue;
      await db.folders.update(folder.id, { ownerId });
      folder.ownerId = ownerId;
      changed = true;
    }
  }
}
