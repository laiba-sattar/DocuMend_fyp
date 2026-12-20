/**
 * auditLog.js — what happened to this account's documents in this browser:
 * sign-ins, exports, shares and sync (S3).
 *
 * Append-only, and each entry carries the hash of the one before it (see
 * auditChain.js). An entry holds a time, an event name, a document's id and a
 * word like "docx". No text, and no title either: the id is looked up when the
 * log is shown, so a deleted document does not leave its name behind.
 *
 * The log stays in this browser. Logging never gets in the way: if it fails,
 * the export or sign-in it describes still goes ahead.
 */
import { db } from './db';
import { cachedUser } from '../api/client';
import { GENESIS, chainIsIntact, linkEntry } from './auditChain.js';

export const EVENTS = {
  'sign-in': 'Signed in',
  'sign-out': 'Signed out',
  'protect-on': 'Sync password set up',
  unlock: 'Documents unlocked',
  lock: 'Documents locked',
  export: 'Exported',
  share: 'Shared',
  receive: 'Received',
  unshare: 'Stopped sharing with someone',
  'shared-edit': 'Changed by someone it is shared with',
  'sync-up': 'Encrypted copy sent to your account',
  'sync-down': 'Downloaded from your account',
};

const TRIES = 5;
const lastEntry = () => db.auditLog.orderBy('seq').last();

async function append(entry) {
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    // Hashing cannot happen inside a database transaction, so the link is made
    // first and stored only if no other tab added an entry in the meantime.
    const linked = await linkEntry((await lastEntry())?.hash ?? GENESIS, entry);
    const stored = await db.transaction('rw', db.auditLog, async () => {
      if (((await lastEntry())?.hash ?? GENESIS) !== linked.prev) return false;
      await db.auditLog.add(linked);
      return true;
    });
    if (stored) return;
  }
}

let tail = Promise.resolve();

/** Adds one entry. Never throws. */
export function logEvent(event, { docId = null, detail = null } = {}) {
  const entry = { at: Date.now(), userId: cachedUser()?.id ?? null, event, docId, detail };
  tail = tail.then(() => append(entry)).catch(() => {});
  return tail;
}

/** The signed-in account's newest entries. */
export async function listEvents(limit = 20) {
  const userId = cachedUser()?.id ?? null;
  return db.auditLog.orderBy('seq').reverse().filter((entry) => entry.userId === userId).limit(limit).toArray();
}

/** Checks the whole chain, every account's entries included. */
export async function logIsIntact() {
  return chainIsIntact(await db.auditLog.orderBy('seq').toArray());
}
