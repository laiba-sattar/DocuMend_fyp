/**
 * quota.js — how much browser storage DocuMend is using (NFR-04-01-04).
 *
 * navigator.storage.estimate() reports usage and quota for the whole site.
 * The per-store sizes are measured by serialising the records, so they are
 * close estimates rather than exact disk bytes.
 */
import { db } from './db';
import { accountId, mineOf } from './owner';
import { textLength } from './textSeal.js';

export const WARN_AT_PERCENT = 80;

/** Size of a set of records once serialised, in bytes. */
function sizeOf(records) {
  return records.reduce((sum, record) => sum + new Blob([JSON.stringify(record)]).size, 0);
}

/** This account's documents, folders and versions. */
async function ownRecords() {
  const [documents, folders, versions] = await Promise.all([db.documents.toArray(), db.folders.toArray(), db.versions.toArray()]);
  const others = new Set(documents.map((doc) => doc.id));
  const mine = mineOf(documents);
  mine.forEach((doc) => others.delete(doc.id));
  const ownFolders = mineOf(folders);
  return {
    documents: mine,
    folders: ownFolders,
    versions: versions.filter((version) => !others.has(version.docId)),
    /** Is something here another account's? */
    shared: others.size > 0 || ownFolders.length < folders.length,
  };
}

/** What this account keeps here. `usage`, and with it `otherBytes`, is the whole site: the browser counts no accounts. */
export async function getStorageReport() {
  const { documents, versions } = await ownRecords();
  const withText = [...documents, ...versions].filter((record) => textLength(record) > 0);
  const documentsBytes = sizeOf(documents);
  const versionsBytes = sizeOf(versions);

  let usage = documentsBytes + versionsBytes;
  let quota = 0;
  let persisted = false;
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate) {
      usage = Math.max(usage, estimate.usage ?? 0);
      quota = estimate.quota ?? 0;
    }
    persisted = (await navigator.storage?.persisted?.()) ?? false;
  } catch {
    // Some browsers (or private windows) don't expose the Storage API.
  }

  const percent = quota ? (usage / quota) * 100 : 0;
  return {
    usage,
    quota,
    percent,
    nearlyFull: percent >= WARN_AT_PERCENT,
    persisted,
    documentsBytes,
    versionsBytes,
    otherBytes: Math.max(0, usage - documentsBytes - versionsBytes),
    documentCount: documents.length,
    versionCount: versions.length,
    /** Documents and versions that hold text, and how many of those are encrypted here. */
    textCount: withText.length,
    sealedCount: withText.filter((record) => record.sealed).length,
    autoVersionCount: versions.filter((v) => v.kind === 'auto').length,
  };
}

/**
 * Asks the browser not to clear DocuMend's data when disk space runs low.
 * Chrome and Edge decide silently; Firefox may show a prompt. Safe to call often.
 */
export async function requestPersistentStorage() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/**
 * Deletes every document, folder, version, key and setting of this account
 * from this browser. When somebody else keeps documents here too, theirs stay,
 * and so do the settings and the activity log, which everybody here shares.
 */
export async function wipeAllData() {
  const { documents, folders, versions, shared } = await ownRecords();
  if (!shared) {
    await db.delete();
    await db.open(); // recreates the empty database so the app keeps working
    return;
  }
  const ids = documents.map((doc) => doc.id);
  const byDocument = [db.documents, db.shareKeys, db.blobMeta, db.blobQueue, db.shares, db.syncQueue];
  await db.transaction('rw', [...byDocument, db.folders, db.versions, db.vaults, db.remoteDocs, db.referenceCache], async () => {
    for (const table of byDocument) await table.bulkDelete(ids);
    await db.folders.bulkDelete(folders.map((folder) => folder.id));
    await db.versions.bulkDelete(versions.map((version) => version.id));
    if (accountId()) await db.vaults.delete(accountId());
    await db.remoteDocs.clear(); // the list of the account signed in now
    await db.referenceCache.clear();
  });
}

/** "512 B" · "14.2 KB" · "3.4 MB" · "1.2 GB" */
export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** "0.02%" for tiny numbers, "12%" otherwise. */
export function formatPercent(percent) {
  if (percent === 0) return '0%';
  if (percent < 1) return `${percent.toFixed(2)}%`;
  return `${Math.round(percent)}%`;
}
