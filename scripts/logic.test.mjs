/**
 * The small rules the pages rely on, without a browser: plans and their
 * limits, dates and counts, citations, the map between the editor and the
 * engine, and the list of checks in Settings.
 * Run with `npm run test:logic`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { findReferenceRegion, formatEntryText, formatInText, initialsOf, isReferenceHeadingText, listNameFor, nextIeeeNumber, STYLE_OPTIONS } from '../src/editor/citations.js';
import { CHECKS, checkIdOf, KIND_LABELS } from '../src/engine/checks.js';
import { analyze } from '../src/engine/fallback.js';
import { buildTextMap, highlightClass, serializeOutline, toRange } from '../src/engine/textmap.js';
import { LIMITS, limitsFor, meetsTier, planFor, PLANS, TIER_ORDER } from '../src/plans/plans.js';
import { clockTime, countWords, formatModified, pageLabel, pagesFor } from '../src/storage/format.js';
import cases from './engine-parity-cases.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---- Plans ---- */

test('each plan allows what its own page promises', () => {
  assert.deepEqual(PLANS.map(({ id }) => id), TIER_ORDER);
  for (const { id, features } of PLANS) {
    const promised = features.filter(({ available }) => available).map(({ label }) => label).join(' | ');
    const { documents, autoVersions } = LIMITS[id];
    assert.ok(promised.includes(`last ${autoVersions} automatic saves`), id);
    if (id === 'BASIC') assert.ok(promised.includes(`${documents} documents`));
    if (id === 'PREMIUM') assert.ok(promised.includes('Unlimited documents') && documents === Infinity);
  }
});

test('an unknown or missing plan counts as Basic, never as more', () => {
  for (const odd of [undefined, null, '', 'GOLD', 'premium']) {
    assert.equal(limitsFor(odd), LIMITS.BASIC);
    assert.equal(planFor(odd).id, 'BASIC');
    assert.equal(meetsTier(odd, 'PREMIUM'), false, String(odd));
  }
  assert.ok(meetsTier('ENTERPRISE', 'PREMIUM') && meetsTier('PREMIUM', 'PREMIUM') && !meetsTier('BASIC', 'PREMIUM'));
});

/* ---- Dates and counts ---- */

test('a date reads as today, yesterday, or the day itself', () => {
  const at = (days, hour) => { const date = new Date(); date.setDate(date.getDate() - days); date.setHours(hour, 5, 0, 0); return date.getTime(); };
  assert.match(formatModified(at(0, 0)), /^today, 12:05\sam$/);
  assert.match(formatModified(at(1, 23)), /^yesterday, 11:05\spm$/);
  assert.equal(formatModified(new Date(2026, 5, 4, 9).getTime()), 'jun 04, 2026');
  assert.equal(clockTime(new Date(2026, 5, 4, 7, 42, 5).getTime()), '07:42:05');
});

test('words and pages are counted the way a reader would', () => {
  assert.equal(countWords('  Two\n\twords  '), 2);
  assert.equal(countWords(''), 0);
  assert.equal(countWords(null), 0);
  assert.deepEqual([0, 1, 500, 501, 1000, undefined].map(pagesFor), [1, 1, 1, 2, 2, 1]);
  assert.deepEqual([0, 1, 2].map(pageLabel), ['1 page', '1 page', '2 pages']);
});

/* ---- Citations ---- */

const PAPER = { surname: 'Khan', given: 'Sana Ali', title: 'Reading at night', venue: 'Journal of Sleep', volume: '3', issue: '2', pages: '10-20', year: '2020' };
const PAIR = { ...PAPER, surname2: 'Malik', given2: 'Omar' };

test('initials are made from any way of writing a first name', () => {
  assert.deepEqual(['John Robert', 'J', 'J. R.', 'Anne-Marie', '', undefined].map(initialsOf), ['J. R.', 'J.', 'J. R.', 'A. M.', '', '']);
});

test('a source is written the way each style asks for', () => {
  assert.equal(formatEntryText('APA', PAIR), 'Khan, S. A., & Malik, O. (2020). Reading at night. Journal of Sleep, 3(2), 10-20.');
  assert.equal(formatEntryText('MLA', PAIR), 'Khan, Sana Ali, and Omar Malik. “Reading at night.” Journal of Sleep, vol. 3, no. 2, 2020, pp. 10-20.');
  assert.equal(formatEntryText('IEEE', PAIR, 4), '[4] S. A. Khan and O. Malik, “Reading at night,” Journal of Sleep, vol. 3, no. 2, pp. 10-20, 2020.');
  assert.equal(formatEntryText('', PAPER), 'Khan, S. A. (2020). Reading at night. Journal of Sleep, 3(2), 10-20.');
});

test('a source without a volume, issue or pages leaves no empty brackets or commas', () => {
  const site = { surname: 'Khan', given: 'Sana', title: 'A page', venue: 'Example Site', year: '2021', url: 'https://example.test/a' };
  for (const style of ['APA', 'MLA', 'IEEE']) {
    const entry = formatEntryText(style, site, 1);
    assert.doesNotMatch(entry, /undefined|\(\)|, ,|,\.|vol\. *,/, `${style}: ${entry}`);
  }
  assert.match(formatEntryText('IEEE', site, 1), /Available: https:\/\/example\.test\/a/);
});

test('the citation in the sentence matches the style', () => {
  assert.equal(formatInText('APA', { surname: 'Khan', year: '2020' }), '(Khan, 2020)');
  assert.equal(formatInText('APA', { surname: 'Khan', surname2: 'Malik', year: '2020' }), '(Khan & Malik, 2020)');
  assert.equal(formatInText('MLA', { surname: 'Khan', page: '12' }), '(Khan 12)');
  assert.equal(formatInText('MLA', { surname: 'Khan', surname2: 'Malik' }), '(Khan and Malik)');
  assert.equal(formatInText('IEEE', { number: 3 }), '[3]');
});

const schema = getSchema([StarterKit]);
const build = (...content) => schema.nodeFromJSON({ type: 'doc', content });
const heading = (value, level = 1) => ({ type: 'heading', attrs: { level }, content: value ? [{ type: 'text', text: value }] : [] });
const para = (value) => ({ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] });
/** What the engine says about a document, as the editor asks it. */
function check(doc, kind = 'Other', style = '') {
  const map = buildTextMap(doc);
  return analyze(map.text, serializeOutline(map.outline), kind, style).issues;
}

test('what the citation dialog writes, the checks accept in the same style', () => {
  for (const { style } of STYLE_OPTIONS) {
    const doc = build(
      para(`Sleep matters ${formatInText(style, { ...PAPER, page: '12', number: 1 })}.`),
      heading(listNameFor(style)),
      para(formatEntryText(style, PAPER, 1)),
    );
    assert.deepEqual(check(doc, 'Other', style).filter(({ kind }) => kind === 'citation').map(({ title }) => title), [], style);
  }
});

test('the reference list is found by any of its names, and ends at the next heading', () => {
  for (const name of ['References', 'REFERENCES:', 'Works Cited', 'bibliography']) assert.ok(isReferenceHeadingText(name), name);
  assert.ok(!isReferenceHeadingText('Reference frames'));
  const doc = build(heading('Method'), para('Words.'), heading('References'), para('[1] S. Khan, 2020.'), para(''), para('[7] O. Malik, “1984,” 2021.'), heading('Appendix'), para('[9] not a source, 1999.'));
  const region = findReferenceRegion(doc);
  assert.deepEqual(region.entries.map(({ number, year }) => [number, year]), [[1, '2020'], [7, '1984']]);
  assert.equal(doc.textBetween(region.entries[1].from, region.entries[1].to), '[7] O. Malik, “1984,” 2021.');
  assert.equal(nextIeeeNumber(region.entries), 8);
  assert.equal(nextIeeeNumber([]), 1);
  assert.equal(findReferenceRegion(build(para('No list here.'))), null);
});

/* ---- Between the editor and the engine ---- */

test('a place the engine names is the same words in the editor', () => {
  const doc = build(heading('Results'), para('First line.'), { type: 'bulletList', content: [{ type: 'listItem', content: [para('An item here.')] }] }, para('Last words.'));
  const map = buildTextMap(doc);
  assert.equal(map.text, 'Results\nFirst line.\nAn item here.\nLast words.');
  for (const words of ['Results', 'line', 'item here', 'Last words.']) {
    const start = map.text.indexOf(words);
    const { from, to } = toRange(map, start, start + words.length);
    assert.equal(doc.textBetween(from, to), words);
  }
  assert.equal(toRange(map, 5, 5), null);
  assert.equal(toRange(buildTextMap(build(para(''))), 0, 4), null);
});

test('headings reach the engine one to a line, without the empty ones', () => {
  const doc = build(heading('One'), heading(''), heading('Two\tand tab', 2));
  assert.equal(serializeOutline(buildTextMap(doc).outline), '1\t0\t3\tOne\n2\t4\t15\tTwo and tab');
});

test('every finding is marked in a colour the stylesheet has', () => {
  const css = fs.readFileSync(path.join(root, 'src/pages/editor.css'), 'utf8');
  for (const kind of [...Object.keys(KIND_LABELS), 'something new']) assert.ok(css.includes(`.${highlightClass(kind).split(' ')[1]}`), kind);
});

/* ---- The checks ---- */

test('every finding the engine can make belongs to a check in Settings, so it can be switched off', () => {
  const unknown = new Set();
  const seen = new Set();
  for (const { text, outline, kind, style } of cases) {
    for (const issue of analyze(text, outline, kind ?? 'Other', style ?? '').issues) {
      const id = checkIdOf(issue);
      if (id) seen.add(id); else unknown.add(issue.title);
      const named = CHECKS.find((entry) => entry.id === id);
      if (named) assert.equal(issue.kind, named.kind, `${issue.title} is filed under another group`);
    }
  }
  assert.deepEqual([...unknown], []);
  assert.ok(seen.size >= 20, `only ${seen.size} checks were seen at work`);
  assert.equal(new Set(CHECKS.map(({ id }) => id)).size, CHECKS.length, 'two checks share an id');
});

test('an empty document, and a very long one, are checked without trouble', () => {
  assert.deepEqual(analyze('', '', 'Thesis', 'APA').issues.filter(({ kind }) => kind !== 'structure'), []);
  const long = Array.from({ length: 4000 }, (_, n) => `Sentence number ${n} talks about topic ${n % 97} in its own way.`).join(' ');
  const start = Date.now();
  analyze(long, '', 'Thesis', 'APA');
  assert.ok(Date.now() - start < 20000, `${Date.now() - start} ms`);
});

/* ---- The files themselves ---- */

test('every import is spelled with the right capital letters, or the live site does not build', () => {
  const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map((name) => name.replaceAll('\\', '/'));
  const names = new Set(files);
  const wrong = [];
  for (const file of files.filter((name) => /\.jsx?$/.test(name) && !name.startsWith('engine/pkg/'))) {
    const code = fs.readFileSync(path.join(root, 'src', file), 'utf8');
    for (const [, from] of code.matchAll(/(?:^import\s|\sfrom\s|import\()\s*['"](\.[^'"?]+)/gm)) {
      const wanted = path.posix.join(path.posix.dirname(file), from);
      if (wanted.startsWith('..') || wanted.startsWith('engine/pkg')) continue;
      if (!['', '.js', '.jsx', '/index.js'].some((end) => names.has(wanted + end) && (end || /\.\w+$/.test(wanted)))) wrong.push(`${file} → ${from}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('a shared link shows a name and a description, and a picture once the site address is known', async () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const tag of ['og:title', 'og:description', 'og:site_name']) assert.match(page, new RegExp(`property="${tag}" content="[^"]+"`), tag);
  assert.match(page, /name="twitter:card" content="summary"/);
  const tagsWith = async (site) => {
    if (site) process.env.SITE_URL = site; else delete process.env.SITE_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const { default: config } = await import(`../vite.config.js?site=${encodeURIComponent(site)}`);
    return config.plugins.flat(Infinity).find((plugin) => plugin?.name === 'documend-link-preview').transformIndexHtml();
  };
  const tags = await tagsWith('https://example.test/');
  const by = Object.fromEntries(tags.map(({ attrs }) => [attrs.property, attrs.content]));
  assert.equal(by['og:url'], 'https://example.test/');
  assert.equal(by['og:image'], 'https://example.test/icons/icon-512.png');
  assert.deepEqual(await tagsWith(''), []);
  delete process.env.SITE_URL;
});
