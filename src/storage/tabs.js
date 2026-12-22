/**
 * tabs.js — news between the tabs of this browser that show DocuMend.
 *
 * When a document's text is stored, the other tabs hear which document it was
 * (only its id), so a tab that shows the same document can load the newer text
 * instead of saving over it later. Nothing here leaves the browser.
 */
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('documend-documents') : null;

/** Tells the other tabs that this document's text was just stored. */
export function announceSaved(docId) {
  channel?.postMessage({ type: 'saved', docId });
}

/** Calls `callback(docId)` each time another tab stores a document's text. Gives the function that stops it. */
export function onSavedInOtherTab(callback) {
  if (!channel) return () => {};
  const listener = (event) => { if (event.data?.type === 'saved') callback(event.data.docId); };
  channel.addEventListener('message', listener);
  return () => channel.removeEventListener('message', listener);
}
