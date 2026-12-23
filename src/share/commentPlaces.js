/**
 * commentPlaces.js — where in the text a comment belongs.
 *
 * A comment carries the words it is about and a few from either side
 * (comments.js), because the text itself is never marked. The document may
 * have changed since, so the place is looked for in three steps:
 *   1. the same words with the same neighbours;
 *   2. other words between the same neighbours: they were corrected;
 *   3. the same words somewhere else, if they are long enough to be sure and
 *      stand in one place only: they were moved.
 * Otherwise the comment has no place any more, and is only shown in the list.
 *
 * Works on the plain text of engine/textmap.js. Runs under `node --test`.
 */
import { buildTextMap, toRange } from '../engine/textmap.js';
import { CONTEXT, MAX_QUOTE } from './comments.js';

const SURE_CONTEXT = 8; // this many neighbouring characters settle which of several matches it is
const SURE_QUOTE = 12;

/** The offset in the plain text of a position in the document. */
function offsetOf({ text, segments }, position) {
  for (const { start, from, length } of segments) {
    if (position <= from) return start;
    if (position <= from + length) return start + (position - from);
  }
  return text.length;
}

/** What a comment on this selection keeps: { quote, before, after }. All empty when no words are selected. */
export function placeAt(doc, from, to) {
  const map = buildTextMap(doc);
  let start = offsetOf(map, from);
  let end = Math.min(offsetOf(map, to), start + MAX_QUOTE);
  while (start < end && /\s/.test(map.text[start])) start += 1;
  while (end > start && /\s/.test(map.text[end - 1])) end -= 1;
  if (start === end) return { quote: '', before: '', after: '' };
  return {
    quote: map.text.slice(start, end),
    before: map.text.slice(Math.max(0, start - CONTEXT), start),
    after: map.text.slice(end, end + CONTEXT),
  };
}

function* everyIndexOf(text, part) {
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) yield at;
}

/** How many characters on both sides of [start, end] are still the ones the comment was written next to. */
function neighbours(text, { before, after }, start, end) {
  let left = 0;
  while (left < before.length && text[start - 1 - left] === before[before.length - 1 - left]) left += 1;
  let right = 0;
  while (right < after.length && text[end + right] === after[right]) right += 1;
  return left + right;
}

/** What stands between the two sides now, at most `longest` characters. The longer side is looked up first; the other must be near it. */
function between(text, before, after, longest) {
  if (Math.max(before.length, after.length) < SURE_CONTEXT) return null;
  if (!before || !after) { // it stood at the very start or the very end
    const start = before ? text.lastIndexOf(before) + before.length : 0;
    const end = after ? text.indexOf(after) : text.length;
    return start >= before.length && end > start && end - start <= longest ? { start, end } : null;
  }
  if (before.length >= after.length) {
    for (const at of everyIndexOf(text, before)) {
      const start = at + before.length;
      const length = text.slice(start, start + longest + after.length).indexOf(after);
      if (length > 0) return { start, end: start + length };
    }
    return null;
  }
  for (const end of everyIndexOf(text, after)) {
    const from = Math.max(0, end - longest - before.length);
    const at = text.slice(from, end).lastIndexOf(before);
    const start = from + at + before.length;
    if (at >= 0 && end > start) return { start, end };
  }
  return null;
}

/** { start, end } in the plain text, or null. */
export function findPlace(text, place) {
  const { quote, before, after } = place;
  if (!quote) return null;
  const matches = [...everyIndexOf(text, quote)].map((start) => {
    const end = start + quote.length;
    return { start, end, same: neighbours(text, place, start, end) };
  });
  const best = matches.reduce((a, b) => (b.same > (a?.same ?? -1) ? b : a), null);
  if (best && best.same >= Math.min(SURE_CONTEXT, before.length + after.length)) return { start: best.start, end: best.end };

  const corrected = between(text, before, after, quote.length * 2 + CONTEXT);
  if (corrected) return corrected;
  return matches.length === 1 && quote.length >= SURE_QUOTE ? { start: best.start, end: best.end } : null;
}

/** The places of many comments at once: a Map from comment id to { from, to } in the document. */
export function placesIn(doc, comments) {
  const map = buildTextMap(doc);
  const places = new Map();
  for (const comment of comments) {
    const found = findPlace(map.text, comment);
    const range = found && toRange(map, found.start, found.end);
    if (range) places.set(comment.id, range);
  }
  return places;
}
