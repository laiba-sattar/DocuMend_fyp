/**
 * openLock.js — which documents are on screen, in any tab of this browser.
 *
 * The editor holds a document while it shows it. Text that came from somewhere
 * else (another device of the account, or somebody it is shared with) replaces
 * a document only while nobody holds it; on screen, the editor shows a note
 * instead. Used by sync/blobs.js and share/sharedDocs.js.
 */
const openLock = (docId) => `documend-open:${docId}`;

/**
 * The editor says which document is on screen, in any tab. Its text is then
 * never replaced from underneath the writer. Wait for `ready` before reading
 * the text: a change may be going in at that very moment.
 */
export function holdOpen(docId) {
  let release;
  const closed = new Promise((resolve) => { release = resolve; });
  const ready = new Promise((resolve) => {
    if (!navigator.locks) resolve();
    else navigator.locks.request(openLock(docId), { mode: 'shared' }, () => { resolve(); return closed; }).catch(resolve);
  });
  return { ready, release };
}

/** Runs `work` only if no tab shows the document, and answers what it answered. Otherwise answers undefined. */
export const whileClosed = (docId, work) => (navigator.locks
  ? navigator.locks.request(openLock(docId), { ifAvailable: true }, (lock) => (lock ? work() : undefined))
  : undefined);
