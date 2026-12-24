/**
 * letGo.js — a new page has the browser let go of the one before it.
 *
 * Chrome keeps a page that was left, stopped as it is, for the Back button. When
 * that happens in the first moments of a first visit, the kept page still holds
 * the databases it was making, and the next page waits for them (still after 50
 * seconds when measured). A kept page that is sent a message is thrown away, and
 * the databases are free.
 */
if (typeof BroadcastChannel === 'function') {
  const channel = new BroadcastChannel('documend-pages');
  channel.onmessage = () => {}; // only a page that listens is sent anything
  channel.postMessage('a new page');
}
