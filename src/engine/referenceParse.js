/**
 * referenceParse.js — S8: what a reference list entry says, and whether the
 * published record agrees with it.
 *
 * Nothing in this file touches the network. referenceLookup.js asks CrossRef,
 * doi.org and Semantic Scholar; this file reads the entries those questions
 * are built from, turns each service's answer into one record shape, and
 * decides what a difference between the two means for the writer.
 *
 * Entries are found the way the offline checks find them (findReferenceList
 * in fallback.js, the twin of engine/src/references.rs), so "the reference
 * list" means the same thing here as everywhere else in the engine.
 *
 * Tested by scripts/reference-lookup.test.mjs, with no network.
 */
import { documentLines, findReferenceList, parseOutline } from './fallback.js';

/** More entries than this, and a first check would take minutes at CrossRef's pace. */
export const MAX_ENTRIES = 80;

/* ---------------------------------------------------------------------------
   Text helpers
   ------------------------------------------------------------------------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** CrossRef titles can carry markup: "Deep learning &amp; <i>networks</i>". */
export function plainTitle(raw) {
  return String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lower case, no accents, no punctuation: "Müller-Lyer’s" is "muller lyer s". */
export function normalize(text) {
  return plainTitle(text)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const wordsOf = (text) => normalize(text).split(' ').filter(Boolean);

/** Shared words over total words (Dice), so word order and "the"s matter little. */
function dice(a, b) {
  if (!a.length || !b.length) return 0;
  const counts = new Map();
  a.forEach((word) => counts.set(word, (counts.get(word) ?? 0) + 1));
  let shared = 0;
  b.forEach((word) => {
    const left = counts.get(word) ?? 0;
    if (left > 0) {
      shared += 1;
      counts.set(word, left - 1);
    }
  });
  return (2 * shared) / (a.length + b.length);
}

/** How close a written title is to a record's, 0 to 1. A record's subtitle may or may not have been written. */
export function titleSimilarity(written, record) {
  const mine = wordsOf(written);
  return Math.max(dice(mine, wordsOf(record.title)), dice(mine, wordsOf(record.fullTitle ?? record.title)));
}

/** Does this surname belong to one of `authors`? "Berg" matches "van den Berg", and the other way round. */
export function surnameMatches(surname, authors) {
  const mine = normalize(surname);
  if (!mine) return false;
  return (authors ?? []).some((name) => {
    const theirs = normalize(name);
    return Boolean(theirs) && (theirs === mine || theirs.endsWith(` ${mine}`) || mine.endsWith(` ${theirs}`));
  });
}

const short = (text, limit = 90) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);

/* ---------------------------------------------------------------------------
   Reading one entry
   ------------------------------------------------------------------------- */

const DOI_PATTERN = /\b10\.\d{4,9}\/[^\s"<>]+/i;
const count = (text, char) => text.split(char).length - 1;

/** The DOI an entry gives, without the full stop or bracket that follows it. */
export function findDoi(text) {
  const found = DOI_PATTERN.exec(text);
  if (!found) return null;
  let doi = found[0];
  for (;;) {
    const last = doi[doi.length - 1];
    if ('.,;:]'.includes(last)) doi = doi.slice(0, -1);
    else if (last === ')' && count(doi, '(') < count(doi, ')')) doi = doi.slice(0, -1);
    else break;
  }
  return { doi, start: found.index, end: found.index + doi.length };
}

const inside = (spans, at) => spans.some(([a, b]) => at >= a && at < b);

/**
 * The year an entry gives, and where. "(2020)" in brackets wins; otherwise
 * the first year standing on its own. A number inside a DOI or link, in a
 * page range ("pp. 1735–1780"), or after "accessed"/"retrieved" is not a
 * publication year.
 */
function findYear(text, blocked) {
  for (const found of text.matchAll(/\((\d{4})[a-z]?(?=\s*[),;])/g)) {
    const value = Number(found[1]);
    if (value >= 1500 && value <= 2099 && !inside(blocked, found.index + 1)) return { value, at: found.index + 1 };
  }
  for (const found of text.matchAll(/(?<![\p{L}\p{N}\-–])(\d{4})(?![\p{N}\-–])/gu)) {
    const value = Number(found[1]);
    if (value >= 1500 && value <= 2099 && !inside(blocked, found.index)) return { value, at: found.index };
  }
  return null;
}

const PARTICLES = '(?:(?:van|von|de|der|den|del|da|di|le|la|du|dos|bin|al)\\s+)*';
const NAME = "\\p{Lu}[\\p{L}'’\\-]+";
const INITIALS_FIRST = new RegExp(`^(?:\\p{Lu}\\.\\s*(?:-\\s*)?)+\\s*(${PARTICLES}${NAME}(?:\\s+${NAME})?)\\s*(?:,|\\band\\b|&)`, 'u');
const SURNAME_FIRST = new RegExp(`^(${PARTICLES}${NAME}(?:\\s+${NAME})?)\\s*,`, 'u');

/** The first author's surname: "LeCun, Y." (APA, MLA, Harvard) or "Y. LeCun," (IEEE). */
export function findSurname(text) {
  const initialsFirst = INITIALS_FIRST.exec(text);
  if (initialsFirst) return initialsFirst[1];
  const surnameFirst = SURNAME_FIRST.exec(text);
  return surnameFirst ? surnameFirst[1] : null;
}

/** Up to the full stop that ends the title. A "?" or "!" belongs to the title; an initial's full stop does not end it. */
function firstSentence(rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const char = rest[i];
    const next = rest[i + 1];
    if (next !== undefined && !/\s/.test(next)) continue;
    if (char === '?' || char === '!') return rest.slice(0, i + 1);
    if (char !== '.') continue;
    const before = rest.slice(0, i).split(/\s+/).pop() ?? '';
    if (/^\p{Lu}$/u.test(before) || /^(?:vol|no|ed|eds|pp|st|vs)$/i.test(before)) continue;
    return rest.slice(0, i);
  }
  return rest;
}

const tidy = (raw) => raw.replace(/^[\s*_]+|[\s*_.,;:]+$/g, '').trim();

/** Long enough to look up: two words and eight letters at least. "Deep learning" is a real title. */
const usable = (title) => (title && title.length >= 8 && title.split(/\s+/).length >= 2 ? short(title, 300) : null);

/** The title: in quotation marks (MLA, IEEE), after "(2020)." (APA), after "2020." (Harvard), or after "Surname, First." (an MLA book). */
function findTitle(text) {
  const quoted = /[“"]([^”"]{3,}?)[”"]/.exec(text);
  if (quoted) return usable(tidy(quoted[1]));
  // A year in brackets, not an issue number: "(2015)." but not "521(7553)".
  const bracketYear = /\(\s*(?:(?:1[5-9]|20)\d\d[a-z]?|n\.\s?d\.)[^)]{0,40}\)\s*[.,]?\s*/i.exec(text);
  if (bracketYear && bracketYear.index < 300) return usable(tidy(firstSentence(text.slice(bracketYear.index + bracketYear[0].length))));
  const bareYear = /^[^"“]{0,250}?[,\s]\d{4}[a-z]?\.\s+/.exec(text);
  if (bareYear) return usable(tidy(firstSentence(text.slice(bareYear[0].length))));
  const author = /^[^,.]{1,80},\s+[^,.]{1,60}\.\s+/.exec(text);
  if (author) return usable(tidy(firstSentence(text.slice(author[0].length))));
  return null;
}

/**
 * Everything the lookup needs from one entry, read from its text with the
 * "[3] " or "3. " in front already removed. `yearAt` is where the year sits
 * in that text, for the one-click "Use 2015".
 */
export function parseEntry(body) {
  const text = body.trim();
  const doi = findDoi(text);
  const links = [...text.matchAll(/(?:https?:\/\/|www\.)\S+/gi)].map((found) => [found.index, found.index + found[0].length]);
  const isWeb = links.some(([a, b]) => !/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i.test(text.slice(a, b)));
  const accessed = /\b(?:accessed|retrieved|viewed)\b/i.exec(text);
  const quoted = /[“"][^”"]*[”"]/.exec(text);
  const blocked = [
    ...links,
    ...(doi ? [[doi.start, doi.end]] : []),
    ...(accessed ? [[accessed.index, text.length]] : []),
    ...(quoted ? [[quoted.index, quoted.index + quoted[0].length]] : []),
  ];
  const year = findYear(text, blocked);
  return {
    text,
    doi: doi?.doi ?? null,
    doiAt: doi?.start ?? null,
    title: findTitle(text),
    surname: findSurname(text),
    year: year?.value ?? null,
    yearAt: year?.at ?? null,
    isWeb,
  };
}

/**
 * Every entry in the document's reference list, with where it sits in the
 * text the engine was given. `start`/`end` cover the whole line;
 * `bodyStart` is where the entry begins once "[3] " is skipped.
 */
export function referenceEntries(text, outline) {
  const lines = documentLines(text);
  const list = findReferenceList(text.length, parseOutline(outline), lines);
  if (!list) return [];
  return list.entries.slice(0, MAX_ENTRIES).map(({ line, mark }) => {
    const afterMark = line.text.slice(mark ? mark.tokenEnd : 0);
    const offset = line.text.length - afterMark.trimStart().length;
    return {
      start: line.start,
      end: line.end,
      bodyStart: line.start + offset,
      number: mark?.number ?? null,
      ...parseEntry(line.text.slice(offset)),
    };
  });
}

/** What to ask about this entry, or null when it gives neither a DOI nor a readable title. */
export function lookupKey(entry) {
  if (entry.doi) return `doi:${entry.doi.toLowerCase()}`;
  if (entry.title) return `title:${normalize(entry.title)}|${normalize(entry.surname ?? '')}`;
  return null;
}

/* ---------------------------------------------------------------------------
   The services' answers, in one shape:
   { doi, title, fullTitle, authors: [surname…], year, years: [year…], source }
   `years` holds every year the work could fairly be cited by (issued, in
   print, online); `year` is the one to suggest.
   ------------------------------------------------------------------------- */

const uniqueYears = (values) => [...new Set(values.filter((value) => Number.isInteger(value)))];

export function fromCrossref(item) {
  const title = plainTitle(item?.title?.[0] ?? '');
  const subtitle = plainTitle(item?.subtitle?.[0] ?? '');
  const yearOf = (date) => date?.['date-parts']?.[0]?.[0];
  const years = uniqueYears([yearOf(item?.issued), yearOf(item?.['published-print']), yearOf(item?.['published-online'])]);
  return {
    doi: item?.DOI ?? null,
    title,
    fullTitle: subtitle ? `${title}: ${subtitle}` : title,
    authors: (item?.author ?? []).map((person) => person.family ?? person.name ?? '').filter(Boolean),
    year: years[0] ?? null,
    years,
    source: 'crossref',
  };
}

export function fromSemanticScholar(paper) {
  const title = plainTitle(paper?.title ?? '');
  const published = Number.parseInt(String(paper?.publicationDate ?? '').slice(0, 4), 10);
  const years = uniqueYears([paper?.year, published]);
  return {
    doi: paper?.externalIds?.DOI ?? null,
    title,
    fullTitle: title,
    authors: (paper?.authors ?? []).map((person) => String(person.name ?? '').trim().split(/\s+/).pop()).filter(Boolean),
    year: years[0] ?? null,
    years,
    source: 'semanticscholar',
  };
}

/**
 * Is this record the work the entry means? A close title is enough; a
 * looser one needs the first author too. A short title ("Deep learning")
 * matches many works, so it needs both.
 */
export function isSameWork(entry, record) {
  if (!entry.title || !record?.title) return false;
  const similarity = titleSimilarity(entry.title, record);
  const author = entry.surname ? surnameMatches(entry.surname, record.authors) : null;
  if (wordsOf(entry.title).length < 4) return similarity >= 0.95 && author === true;
  if (similarity >= 0.9) return true;
  return similarity >= 0.75 && author === true;
}

/** The record most like the entry, among those that are the same work. */
export function bestMatch(entry, records) {
  let best = null;
  let bestScore = -1;
  for (const record of records ?? []) {
    if (!isSameWork(entry, record)) continue;
    const score = titleSimilarity(entry.title, record);
    if (score > bestScore) {
      best = record;
      bestScore = score;
    }
  }
  return best;
}

/* ---------------------------------------------------------------------------
   What it means for the writer: issues in the engine's own shape
   (docs/engine-protocol.md), so the review panel shows them like any other.
   ------------------------------------------------------------------------- */

function authorList(authors) {
  const named = authors.slice(0, 3).join(', ');
  return authors.length > 3 ? `${named} et al.` : named;
}

/**
 * The issues one entry raises, given what the lookup found.
 *
 *   lookup.outcome  'found' (with a record), 'registered' (the DOI exists but
 *                   no record came with it), or 'not-found'
 *   lookup.unanswered  services that did not answer, for honest wording
 *
 * An entry that matches its record raises nothing. A web page that is not
 * found raises nothing either: CrossRef and Semantic Scholar do not list them.
 */
export function findingsFor(entry, lookup) {
  if (!lookup || lookup.outcome === 'registered') return [];
  const location = entry.number ? `Reference ${entry.number}` : 'Reference list';
  const issue = (key, title, message, severity, start, end, repairs = []) => ({
    id: `online-${key}-${entry.start}`,
    kind: 'citation',
    title,
    message,
    severity,
    location,
    start,
    end,
    related: [],
    repairs,
    suggestion: null,
    outline: [],
  });
  const doiStart = entry.doi ? entry.bodyStart + entry.doiAt : entry.start;
  const doiEnd = entry.doi ? doiStart + entry.doi.length : entry.end;

  if (lookup.outcome === 'not-found') {
    if (entry.doi) {
      return [issue('doi', 'DOI not found',
        `No DOI registry knows ${entry.doi}. Check it for a typo, or copy it again from the publisher’s page.`,
        'medium', doiStart, doiEnd)];
    }
    if (entry.isWeb) return [];
    const asked = lookup.unanswered?.includes('semanticscholar')
      ? 'CrossRef has no work with this title, and Semantic Scholar did not answer.'
      : 'Neither CrossRef nor Semantic Scholar has a work with this title.';
    return [issue('missing', 'Reference not found online',
      `${asked} Check the title and authors, or that the source exists. Books, reports and theses are often missing from both.`,
      'low', entry.start, entry.end)];
  }

  const record = lookup.record;
  if (!record) return [];
  const similarity = entry.title ? titleSimilarity(entry.title, record) : null;

  // A DOI that leads somewhere else entirely: nothing else is worth comparing.
  if (entry.doi && similarity !== null && similarity < 0.5) {
    return [issue('other-work', 'DOI belongs to a different work',
      `${entry.doi} is the DOI of “${short(record.fullTitle)}”${record.year ? ` (${record.year})` : ''}, not of this reference. Check the DOI.`,
      'medium', doiStart, doiEnd)];
  }

  const issues = [];
  if (entry.year && record.years.length && !record.years.includes(entry.year)) {
    const at = entry.bodyStart + entry.yearAt;
    issues.push(issue('year', 'Year differs from the published record',
      `This reference gives ${entry.year}; the published record of “${short(record.fullTitle, 60)}” gives ${record.year}.`,
      'medium', at, at + 4,
      [{ label: `Use ${record.year}`, start: at, end: at + 4, text: String(record.year) }]));
  }
  if (similarity !== null && similarity < 0.9) {
    issues.push(issue('title', 'Title differs from the published record',
      `The published title is “${short(record.fullTitle, 160)}”.`,
      'low', entry.start, entry.end));
  }
  if (entry.surname && record.authors.length && !surnameMatches(entry.surname, record.authors.slice(0, 1))) {
    issues.push(issue('author', 'First author differs from the published record',
      `The published record lists ${authorList(record.authors)}; this reference starts with ${entry.surname}.`,
      'low', entry.start, entry.end));
  }
  if (!entry.doi && record.doi) {
    const lastChar = entry.text[entry.text.length - 1];
    issues.push(issue('doi-missing', 'DOI missing',
      `This reference has no DOI. The published record’s DOI is ${record.doi}.`,
      'low', entry.start, entry.end,
      [{ label: 'Add the DOI', start: entry.end - 1, end: entry.end, text: `${lastChar} https://doi.org/${record.doi}` }]));
  }
  return issues;
}
