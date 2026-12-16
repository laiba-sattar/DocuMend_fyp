/**
 * referenceLookup.js — S8: looking a reference list up online.
 *
 * The worker calls into this file only once "Check references online" is
 * turned on in Settings. With the switch off nothing here runs, so nothing
 * can be sent. (Vite bundles it into the worker file either way: a worker's
 * dynamic imports are inlined.)
 *
 * What leaves the device, per reference, and nothing else:
 *
 *   CrossRef           the DOI; or else the title and the first author's surname
 *   doi.org            the DOI, only when CrossRef does not know it
 *   Semantic Scholar   the title, only when CrossRef found no match
 *
 * plus, to CrossRef, the project's contact address (`mailto`, from
 * VITE_CROSSREF_MAILTO) when one is set, which CrossRef asks tools to send so
 * it can get in touch about heavy use. The year is never sent: it is compared
 * here. No cookies and no Referer go with any request, and nothing goes
 * through DocuMend's own server.
 *
 * One request at a time to each service, spaced to CrossRef's public limits
 * (5 lookups and 1 search a second, read from its X-Rate-Limit headers on
 * 16 Dec 2026). Semantic Scholar's free tier is often busy, and its "429 Too
 * Many Requests" carries no CORS header, so the browser reports it as a failed
 * fetch: that is treated as "did not answer", never as "not found".
 *
 * Answers are kept (storage/referenceCache.js), so a reference is looked up
 * once, not on every keystroke.
 */
import { readCachedLookup, writeCachedLookup } from '../storage/referenceCache';
import {
  bestMatch,
  findingsFor,
  fromCrossref,
  fromSemanticScholar,
  lookupKey,
  referenceEntries,
} from './referenceParse';

const MAILTO = (import.meta.env.VITE_CROSSREF_MAILTO || '').trim();
const CROSSREF_FIELDS = 'DOI,title,subtitle,author,issued,published-print,published-online';
const TIMEOUT_MS = 12000;

/** The least time between two requests in the same queue. */
const GAP_MS = { 'crossref-work': 250, 'crossref-search': 1100, 'doi.org': 250, semanticscholar: 1100 };

const lastSent = {};
const queues = {};
const pausedUntil = {};
const pauseLength = {};

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const isOffline = () => globalThis.navigator?.onLine === false;

/** Runs `task` in `queue`'s turn, no sooner than its gap after the last one. */
function paced(queue, task) {
  const run = async () => {
    const wait = (lastSent[queue] ?? 0) + GAP_MS[queue] - Date.now();
    if (wait > 0) await sleep(wait);
    lastSent[queue] = Date.now();
    return task();
  };
  const turn = (queues[queue] ?? Promise.resolve()).then(run, run);
  queues[queue] = turn.catch(() => {});
  return turn;
}

/** A service that said "too many" (or would not answer) is left alone a while: 15 s, doubling to 2 min. */
function pause(host) {
  pauseLength[host] = Math.min(120000, Math.max(15000, (pauseLength[host] || 0) * 2));
  pausedUntil[host] = Date.now() + pauseLength[host];
}

/**
 * GET some JSON. { ok: true, data } — data is null for a 404, which every
 * service here uses for "no such thing" — or { ok: false, reason } with
 * reason 'offline', 'busy' or 'error'.
 */
async function getJson(url, host) {
  if (Date.now() < (pausedUntil[host] ?? 0)) return { ok: false, reason: 'busy' };
  if (isOffline()) return { ok: false, reason: 'offline' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (response.status === 404) return { ok: true, data: null };
    if (response.status === 429 || response.status >= 500) {
      pause(host);
      return { ok: false, reason: 'busy' };
    }
    if (!response.ok) return { ok: false, reason: 'error' };
    pauseLength[host] = 0;
    return { ok: true, data: await response.json() };
  } catch {
    if (isOffline()) return { ok: false, reason: 'offline' };
    pause(host);
    return { ok: false, reason: 'busy' };
  } finally {
    clearTimeout(timer);
  }
}

function crossrefUrl(path, params = {}) {
  const query = new URLSearchParams(params);
  if (MAILTO) query.set('mailto', MAILTO);
  const search = query.toString();
  return `https://api.crossref.org${path}${search ? `?${search}` : ''}`;
}

/** Sends: the DOI. */
async function crossrefByDoi(doi) {
  const answer = await paced('crossref-work', () => getJson(crossrefUrl(`/works/${encodeURIComponent(doi)}`), 'crossref'));
  if (!answer.ok) return answer;
  return { ok: true, record: answer.data?.message ? fromCrossref(answer.data.message) : null };
}

/** Sends: the title, and the first author's surname when the entry gives one. */
async function crossrefSearch(entry) {
  const params = { 'query.bibliographic': entry.title, rows: '5', select: CROSSREF_FIELDS };
  if (entry.surname) params['query.author'] = entry.surname;
  const answer = await paced('crossref-search', () => getJson(crossrefUrl('/works', params), 'crossref'));
  if (!answer.ok) return answer;
  return { ok: true, records: (answer.data?.message?.items ?? []).map(fromCrossref) };
}

/** Sends: the DOI. Asks the DOI registry itself whether it exists at all (DataCite DOIs are not in CrossRef). */
async function doiRegistered(doi) {
  const answer = await paced('doi.org', () => getJson(`https://doi.org/api/handles/${encodeURIComponent(doi)}`, 'doi.org'));
  if (!answer.ok) return answer;
  return { ok: true, registered: answer.data?.responseCode === 1 };
}

/** Sends: the title. */
async function semanticScholarMatch(entry) {
  const query = new URLSearchParams({ query: entry.title, fields: 'title,year,authors,externalIds,publicationDate' });
  const answer = await paced('semanticscholar', () => getJson(`https://api.semanticscholar.org/graph/v1/paper/search/match?${query}`, 'semanticscholar'));
  if (!answer.ok) return answer;
  return { ok: true, records: (answer.data?.data ?? []).map(fromSemanticScholar) };
}

/**
 * Looks one entry up. Gives { outcome, record, sources, unanswered?, partial? },
 * or { unavailable: reason } when it could not be decided right now.
 */
async function lookUp(entry) {
  if (entry.doi) {
    const crossref = await crossrefByDoi(entry.doi);
    if (!crossref.ok) return { unavailable: crossref.reason };
    if (crossref.record) return { outcome: 'found', record: crossref.record, sources: ['crossref'] };
    const registry = await doiRegistered(entry.doi);
    if (!registry.ok) return { unavailable: registry.reason };
    return { outcome: registry.registered ? 'registered' : 'not-found', record: null, sources: ['crossref', 'doi.org'] };
  }

  const crossref = await crossrefSearch(entry);
  if (!crossref.ok) return { unavailable: crossref.reason };
  const match = bestMatch(entry, crossref.records);
  if (match) return { outcome: 'found', record: match, sources: ['crossref'] };

  const scholar = await semanticScholarMatch(entry);
  if (!scholar.ok) {
    if (scholar.reason === 'offline') return { unavailable: 'offline' };
    return { outcome: 'not-found', record: null, sources: ['crossref'], unanswered: ['semanticscholar'], partial: true };
  }
  const second = bestMatch(entry, scholar.records);
  if (second) return { outcome: 'found', record: second, sources: ['crossref', 'semanticscholar'] };
  return { outcome: 'not-found', record: null, sources: ['crossref', 'semanticscholar'] };
}

/** A pass that has gone stale may still be waiting on an answer; the next pass shares it rather than asking again. */
const inflight = new Map();

function lookUpOnce(question, entry) {
  if (!inflight.has(question)) inflight.set(question, lookUp(entry).finally(() => inflight.delete(question)));
  return inflight.get(question);
}

/* ---- remembering answers ---------------------------------------------- */

const memory = new Map();

async function recall(question) {
  if (memory.has(question)) return memory.get(question);
  try {
    const row = await readCachedLookup(question);
    if (row) memory.set(question, row);
    return row;
  } catch {
    return null; // a blocked or missing database only costs a repeat lookup
  }
}

async function remember(question, answer) {
  memory.set(question, answer);
  try {
    await writeCachedLookup(question, answer);
  } catch {
    // as above: the answer still counts for this session
  }
}

/** Drops what this worker remembers. The stored answers are cleared by the Settings page. */
export function forget() {
  memory.clear();
}

/* ---- one pass over the reference list --------------------------------- */

function report(entries, checkable, answers, state, unavailable) {
  const issues = [];
  let verified = 0;
  let flagged = 0;
  let partial = false;
  answers.forEach((answer, entry) => {
    const found = findingsFor(entry, answer);
    issues.push(...found);
    if (found.length) flagged += 1;
    else if (answer.outcome !== 'not-found') verified += 1;
    if (answer.partial) partial = true;
  });
  return {
    state,
    issues,
    summary: {
      entries: entries.length,
      checkable: checkable.length,
      checked: answers.size,
      verified,
      flagged,
      partial,
      unavailable,
    },
  };
}

/**
 * Checks the reference list in `text`. With `network: false` it only uses
 * answers already kept, so it can run straight after every analysis; with
 * `network: true` it asks about the rest, one at a time, calling `onUpdate`
 * after each answer so findings appear as they arrive.
 *
 * Gives { state, issues, summary }, or null if `isStale()` said to stop.
 * state: 'done' | 'waiting' (some not asked yet) | 'checking' | 'offline' | 'busy' | 'error'
 */
export async function checkReferences(text, outline, { network = false, isStale = () => false, onUpdate } = {}) {
  const entries = referenceEntries(text, outline);
  const checkable = entries.filter((entry) => lookupKey(entry));
  const answers = new Map();
  for (const entry of checkable) {
    const kept = await recall(lookupKey(entry));
    if (kept) answers.set(entry, kept);
  }
  const waiting = checkable.filter((entry) => !answers.has(entry));
  if (!waiting.length) return report(entries, checkable, answers, 'done', null);
  if (!network) return report(entries, checkable, answers, 'waiting', null);
  if (isOffline()) return report(entries, checkable, answers, 'offline', 'offline');

  onUpdate?.(report(entries, checkable, answers, 'checking', null));
  let unavailable = null;
  for (const entry of waiting) {
    if (isStale()) return null;
    const question = lookupKey(entry);
    const already = await recall(question); // the same reference listed twice
    const answer = already ?? await lookUpOnce(question, entry);
    if (answer.unavailable) {
      unavailable = answer.unavailable;
      break;
    }
    if (!already) await remember(question, answer);
    answers.set(entry, answer);
    if (!isStale()) onUpdate?.(report(entries, checkable, answers, 'checking', null));
  }
  if (isStale()) return null;
  return report(entries, checkable, answers, unavailable ?? 'done', unavailable);
}
