/**
 * auditChain.js — the hash chain behind the activity log (S3).
 *
 * Every entry carries the hash of the one before it, so changing or removing
 * an entry in the middle breaks every hash after it. What this cannot do:
 * notice that the newest entries were cut off the end, or stop someone with
 * full access to this browser from rebuilding the whole chain. It shows that
 * the log was not quietly edited; it is not proof against the owner.
 */
export const GENESIS = '0'.repeat(64);

async function hashOf(prev, { at, userId, event, docId, detail }) {
  const input = JSON.stringify([prev, at, userId ?? null, event, docId ?? null, detail ?? null]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The entry, linked to the one before it. */
export async function linkEntry(prev, entry) {
  return { ...entry, prev, hash: await hashOf(prev, entry) };
}

/** Is every entry, oldest first, exactly as it was written? */
export async function chainIsIntact(entries) {
  let prev = GENESIS;
  for (const entry of entries) {
    if (entry.prev !== prev || entry.hash !== (await hashOf(prev, entry))) return false;
    prev = entry.hash;
  }
  return true;
}
