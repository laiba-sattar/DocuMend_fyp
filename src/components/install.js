/**
 * install.js — DocuMend as an app of its own, with a window and an icon.
 *
 * Chrome and Edge say when the site can be installed, once, soon after it
 * opens. That moment is kept here until somebody presses Install app. Safari on
 * an iPhone or iPad says nothing, and only the reader can add it there.
 */
let offer = null; // Chrome's and Edge's own question, to be asked later
const listeners = new Set();
const tell = () => listeners.forEach((listener) => listener());

const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** An installed app keeps the documents: the browser is asked not to clear them when the disk is full. */
const keepDocuments = () => navigator.storage?.persist?.().catch(() => {});

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault(); // no bar of the browser's own over the page
  offer = event;
  tell();
});
window.addEventListener('appinstalled', () => {
  offer = null;
  keepDocuments();
  tell();
});
if (isInstalled()) keepDocuments();

export function subscribeInstall(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How it can be installed here: 'ask', 'by-hand' (iPhone, iPad), or null when it is or cannot be. */
export function wayToInstall() {
  if (isInstalled()) return null;
  if (offer) return 'ask';
  return isApplePhone() ? 'by-hand' : null;
}

/** Shows the browser's own question. It can be asked once; after a no, the browser offers it again later. */
export async function install() {
  const asked = offer;
  offer = null;
  await asked?.prompt();
  tell();
}
