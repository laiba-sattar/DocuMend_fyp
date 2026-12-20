/**
 * referenceCache.js — what S8 learned when it looked a reference up online,
 * so the same reference is never asked about twice (docs/data-model.md,
 * store `referenceCache`).
 *
 * Read and written by the engine's worker (engine/referenceLookup.js) while
 * "Check references online" is on; emptied by the Settings page when it is
 * turned off. Each row is keyed by a hash of the question ("doi:10.…" or
 * "title:…|surname"), so the keys do not spell out what the writer cites.
 *
 * A "found" answer is kept 90 days, "not found" 7 days (sources get indexed
 * late), and a "not found" given while Semantic Scholar was not answering
 * only a day. A service that did not answer at all is never written here.
 */
import { db } from './db';

const DAY = 24 * 60 * 60 * 1000;
const KEEP = { found: 90 * DAY, registered: 90 * DAY, 'not-found': 7 * DAY };

/** FNV-1a, twice over: only for http:// LAN addresses, where crypto.subtle is missing. */
function fallbackHash(text) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

async function keyFor(question) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return fallbackHash(question);
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(question));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The stored answer to `question`, or null when there is none or it is too old. */
export async function readCachedLookup(question) {
  const row = await db.referenceCache.get(await keyFor(question));
  if (!row) return null;
  const keep = row.partial ? DAY : (KEEP[row.outcome] ?? DAY);
  return Date.now() - row.checkedAt > keep ? null : row;
}

/** Keeps an answer: { outcome, record, sources, unanswered?, partial? }. */
export async function writeCachedLookup(question, answer) {
  await db.referenceCache.put({ ...answer, key: await keyFor(question), checkedAt: Date.now() });
}

/** Forgets every answer. Called when "Check references online" is turned off. */
export function clearReferenceCache() {
  return db.referenceCache.clear();
}
