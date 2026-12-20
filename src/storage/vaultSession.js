/**
 * vaultSession.js — the unlocked vault key.
 *
 * Held in memory, and mirrored into sessionStorage so a refresh of this same
 * tab does not force the passphrase prompt again. sessionStorage is gone the
 * moment the tab closes, by the browser's own doing — nothing here is ever
 * written to localStorage, IndexedDB or the server. A mirrored copy that has
 * sat untouched past IDLE_LIMIT_MS is treated as stale and discarded at
 * restore time, so walking away and coming back much later still asks again.
 */
import { toBase64, fromBase64 } from './base64';

const STORAGE_KEY = 'documend.vaultSession';
const IDLE_LIMIT_MS = 30 * 60 * 1000;

let vaultKey = null;
const listeners = new Set();

const notify = () => listeners.forEach((callback) => callback());

function readEntry() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeEntry(entry) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Storage blocked (private mode, quota, etc.) — the in-memory key still
    // works for the rest of this tab's life, it just won't survive a refresh.
  }
}

export const setVaultKey = (key) => {
  vaultKey = key;
  notify();
  if (!key) return;
  answerUnlock(true); // unlocked from Settings while the question was open counts too
  crypto.subtle.exportKey('raw', key)
    .then((raw) => writeEntry({ raw: toBase64(raw), expiresAt: Date.now() + IDLE_LIMIT_MS }))
    .catch(() => {});
};

/** Every read extends the idle timer — only a tab left untouched this long locks itself. */
export const getVaultKey = () => {
  if (vaultKey) {
    const entry = readEntry();
    if (entry) writeEntry({ ...entry, expiresAt: Date.now() + IDLE_LIMIT_MS });
  }
  return vaultKey;
};

/** The same key for work done on a timer, which must not count as someone using the tab. */
export const peekVaultKey = () => vaultKey;

export const clearVaultKey = () => {
  vaultKey = null;
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* already gone */ }
  notify();
  answerUnlock(false);
};

let restoring = null;

/**
 * Brings back a key this same tab unlocked earlier, unless it sat idle past
 * the limit. Returns whether the vault is open, so the caller knows whether to
 * also fetch what changed while this tab was away. The app asks when it
 * starts, and so does the first document opened; both get the same answer.
 */
export function restoreVaultKey() {
  if (vaultKey) return Promise.resolve(true);
  restoring ??= readMirroredKey().finally(() => { restoring = null; });
  return restoring;
}

async function readMirroredKey() {
  const entry = readEntry();
  if (!entry || Date.now() > entry.expiresAt) {
    if (entry) { try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* already gone */ } }
    return false;
  }
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      fromBase64(entry.raw),
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
    if (!readEntry()) return false; // locked or signed out in the meantime
    vaultKey = key;
    writeEntry({ ...entry, expiresAt: Date.now() + IDLE_LIMIT_MS });
    notify();
    return true;
  } catch {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* already gone */ }
    return false;
  }
}

/* ---------------------------------------------------------------------------
   Asking for the password
   ------------------------------------------------------------------------- */

let unlockRequest = null; // { promise, resolve } while the question is on screen

/**
 * Asks the reader to unlock (components/UnlockDialog.jsx shows the question).
 * Resolves true once the vault is open, false if they closed it. Several
 * callers at once share one question.
 */
export function requestUnlock() {
  if (vaultKey) return Promise.resolve(true);
  if (!unlockRequest) {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    unlockRequest = { promise, resolve };
    notify();
  }
  return unlockRequest.promise;
}

export function answerUnlock(opened) {
  if (!unlockRequest) return;
  const { resolve } = unlockRequest;
  unlockRequest = null;
  notify();
  resolve(opened);
}

export const unlockWanted = () => unlockRequest !== null;

/** Lets a component re-render when the vault locks, unlocks, or is restored — `useSyncExternalStore(subscribeVaultKey, getVaultKey)`. */
export function subscribeVaultKey(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
