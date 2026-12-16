/**
 * reference-lookup.test.mjs — S8, checking references online, without the
 * network. Covers reading an entry (title, first author, year, DOI) in APA,
 * MLA, IEEE and Harvard, turning CrossRef and Semantic Scholar answers into
 * one record shape, deciding which answer is the same work, and the issues
 * that come out. The answers below have the shape the real services return.
 *
 *   node --test scripts/reference-lookup.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bestMatch,
  findDoi,
  findingsFor,
  fromCrossref,
  fromSemanticScholar,
  isSameWork,
  lookupKey,
  normalize,
  parseEntry,
  plainTitle,
  referenceEntries,
  titleSimilarity,
} from '../src/engine/referenceParse.js';

/* ---- the published records used below -------------------------------- */

const NATURE = fromCrossref({
  DOI: '10.1038/nature14539',
  title: ['Deep learning'],
  author: [
    { given: 'Yann', family: 'LeCun', sequence: 'first' },
    { given: 'Yoshua', family: 'Bengio' },
    { given: 'Geoffrey', family: 'Hinton' },
  ],
  issued: { 'date-parts': [[2015, 5, 27]] },
  'published-print': { 'date-parts': [[2015, 5, 28]] },
  'published-online': { 'date-parts': [[2015, 5, 27]] },
});

const ISSCC = fromCrossref({
  DOI: '10.1109/isscc.2019.8662396',
  title: ['1.1 Deep Learning Hardware: Past, Present, and Future'],
  author: [{ given: 'Yann', family: 'LeCun' }],
  issued: { 'date-parts': [[2019, 2]] },
});

const RESNET = fromCrossref({
  DOI: '10.1109/cvpr.2016.90',
  title: ['Deep Residual Learning for Image Recognition'],
  author: [{ family: 'He' }, { family: 'Zhang' }, { family: 'Ren' }, { family: 'Sun' }],
  issued: { 'date-parts': [[2016, 6]] },
});

/** A document whose last section is a reference list, with its outline. */
function documentWith(entries) {
  const text = `Some body text that cites things.\nReferences\n${entries.join('\n')}`;
  const start = text.indexOf('References');
  return { text, outline: `1\t${start}\t${start + 'References'.length}\tReferences` };
}

/** Applies one repair to the text, as the editor would. */
const applyRepair = (text, repair) => text.slice(0, repair.start) + repair.text + text.slice(repair.end);

/* ---- reading an entry -------------------------------------------------- */

test('reads an APA entry with a DOI link', () => {
  const entry = parseEntry('LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539');
  assert.equal(entry.doi, '10.1038/nature14539');
  assert.equal(entry.title, 'Deep learning');
  assert.equal(entry.surname, 'LeCun');
  assert.equal(entry.year, 2015);
  assert.equal(entry.isWeb, false, 'a doi.org link is not a web page');
});

test('reads an IEEE entry: quoted title, initials before the surname', () => {
  const entry = parseEntry('K. He, X. Zhang, S. Ren, and J. Sun, "Deep residual learning for image recognition," in Proc. IEEE CVPR, 2016, pp. 770–778.');
  assert.equal(entry.title, 'Deep residual learning for image recognition');
  assert.equal(entry.surname, 'He');
  assert.equal(entry.year, 2016);
  assert.equal(entry.doi, null);
});

test('a page range is not a year', () => {
  const entry = parseEntry('S. Hochreiter and J. Schmidhuber, “Long short-term memory,” Neural Comput., vol. 9, no. 8, pp. 1735–1780, 1997.');
  assert.equal(entry.year, 1997);
  assert.equal(entry.surname, 'Hochreiter');
  assert.equal(entry.title, 'Long short-term memory');
});

test('reads an MLA entry', () => {
  const entry = parseEntry('Vaswani, Ashish, et al. "Attention Is All You Need." Advances in Neural Information Processing Systems, 2017.');
  assert.equal(entry.title, 'Attention Is All You Need');
  assert.equal(entry.surname, 'Vaswani');
  assert.equal(entry.year, 2017);
});

test('reads a Harvard entry, and an MLA book', () => {
  const harvard = parseEntry('Smith, J., 2019. Quiet gardens and loud cities. London: Penguin.');
  assert.equal(harvard.title, 'Quiet gardens and loud cities');
  assert.equal(harvard.year, 2019);
  const book = parseEntry('Morrison, Toni. Beloved and other things. Knopf, 1987.');
  assert.equal(book.title, 'Beloved and other things');
  assert.equal(book.surname, 'Morrison');
  assert.equal(book.year, 1987);
});

test('an issue number in brackets is not the year', () => {
  const entry = parseEntry('LeCun, Y., Bengio, Y. and Hinton, G., 2015. Deep learning. Nature, 521(7553), pp.436-444.');
  assert.equal(entry.year, 2015);
  assert.equal(entry.title, 'Deep learning');
});

test('an organisation as author, a web page, and an access date', () => {
  const who = parseEntry('World Health Organization. (2020). Coronavirus disease (COVID-19) advice. https://www.who.int/emergencies');
  assert.equal(who.surname, null);
  assert.equal(who.isWeb, true);
  assert.equal(who.year, 2020);
  assert.equal(who.title, 'Coronavirus disease (COVID-19) advice');
  const page = parseEntry('Doe, Jane. "A page about many things." Example Site, www.example.com/page. Accessed 5 May 2021.');
  assert.equal(page.year, null, 'the access date is not when the work was published');
});

test('keeps brackets that belong to a DOI, drops the full stop after it', () => {
  assert.equal(findDoi('Lancet. doi:10.1016/S0140-6736(20)30183-5.').doi, '10.1016/S0140-6736(20)30183-5');
  assert.equal(findDoi('(see https://doi.org/10.1000/xyz123).').doi, '10.1000/xyz123');
  assert.equal(findDoi('No identifier here.'), null);
});

test('cleans markup out of titles', () => {
  assert.equal(plainTitle('Deep learning &amp; <i>convolutional</i> networks'), 'Deep learning & convolutional networks');
  assert.equal(normalize('Müller-Lyer’s Illusion'), 'muller lyer s illusion');
});

test('finds the reference list and where each entry sits', () => {
  const { text, outline } = documentWith([
    '[1] LeCun, Y. (2015). Deep learning. Nature.',
    '[2] K. He, "Deep residual learning for image recognition," 2016.',
  ]);
  const entries = referenceEntries(text, outline);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].number, 1);
  assert.equal(text.slice(entries[0].bodyStart, entries[0].bodyStart + 5), 'LeCun');
  assert.equal(text.slice(entries[0].bodyStart + entries[0].yearAt, entries[0].bodyStart + entries[0].yearAt + 4), '2015');
  assert.equal(text.slice(entries[1].start, entries[1].end), '[2] K. He, "Deep residual learning for image recognition," 2016.');
});

test('no reference heading, nothing to look up', () => {
  assert.deepEqual(referenceEntries('Just text [1].', ''), []);
});

test('the lookup key is the DOI, or else the title and surname', () => {
  assert.equal(lookupKey(parseEntry('Doe, J. (2020). A title of four words. doi:10.1000/ABC')), 'doi:10.1000/abc');
  assert.equal(lookupKey(parseEntry('Doe, J. (2020). A Title, of Four Words. Journal.')), 'title:a title of four words|doe');
  assert.equal(lookupKey(parseEntry('Notes.')), null);
});

/* ---- the services' answers -------------------------------------------- */

test('a CrossRef record keeps every year the work can be cited by', () => {
  assert.deepEqual(NATURE.years, [2015]);
  assert.deepEqual(NATURE.authors, ['LeCun', 'Bengio', 'Hinton']);
  const both = fromCrossref({ title: ['T'], issued: { 'date-parts': [[2015]] }, 'published-print': { 'date-parts': [[2016]] } });
  assert.deepEqual(both.years, [2015, 2016]);
  const withSubtitle = fromCrossref({ title: ['Main'], subtitle: ['and the rest'] });
  assert.equal(withSubtitle.fullTitle, 'Main: and the rest');
});

test('a Semantic Scholar record in the same shape', () => {
  const record = fromSemanticScholar({
    paperId: 'abc',
    title: 'Attention is All you Need',
    year: 2017,
    publicationDate: '2017-06-12',
    authors: [{ name: 'Ashish Vaswani' }, { name: 'Noam M. Shazeer' }],
    externalIds: { ArXiv: '1706.03762' },
  });
  assert.equal(record.doi, null);
  assert.deepEqual(record.authors, ['Vaswani', 'Shazeer']);
  assert.deepEqual(record.years, [2017]);
});

/* ---- is it the same work? --------------------------------------------- */

test('a short title needs the author too', () => {
  const lecun = parseEntry('LeCun, Y. (2015). Deep learning. Nature.');
  assert.equal(bestMatch(lecun, [ISSCC, NATURE]), NATURE);
  const anonymous = parseEntry('(2015). Deep learning. Nature.');
  assert.equal(bestMatch(anonymous, [NATURE]), null);
});

test('a long title can match on its own; a different one never does', () => {
  const entry = parseEntry('“Deep residual learning for image recognition,” 2016.');
  assert.equal(isSameWork(entry, RESNET), true);
  const other = parseEntry('He, K. (2016). Residual networks in deep gardens and sheds. Garden Journal.');
  assert.equal(isSameWork(other, RESNET), false);
  assert.ok(titleSimilarity('Deep Residual Learning for Image Recognition', RESNET) > 0.99);
});

/* ---- what the writer is told ------------------------------------------ */

/** The entry as it sits in a document, so offsets are real. */
function placed(line) {
  const { text, outline } = documentWith([line]);
  return { text, entry: referenceEntries(text, outline)[0] };
}

test('the three findings of the S8 "done when": real DOI, wrong year, made-up source', () => {
  const real = placed('LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539');
  assert.deepEqual(findingsFor(real.entry, { outcome: 'found', record: NATURE }), [], 'a matching record raises nothing');

  const wrongYear = placed('LeCun, Y., Bengio, Y., & Hinton, G. (2013). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539');
  const yearIssues = findingsFor(wrongYear.entry, { outcome: 'found', record: NATURE });
  assert.equal(yearIssues.length, 1);
  assert.equal(yearIssues[0].title, 'Year differs from the published record');
  assert.equal(wrongYear.text.slice(yearIssues[0].start, yearIssues[0].end), '2013');
  const fixed = applyRepair(wrongYear.text, yearIssues[0].repairs[0]);
  assert.ok(fixed.includes('(2015). Deep learning.'));

  const madeUp = placed('Khan, A. (2021). Quantum gardening for submarine llamas. Journal of Imaginary Results, 4(2), 1–9.');
  const missing = findingsFor(madeUp.entry, { outcome: 'not-found', record: null });
  assert.equal(missing.length, 1);
  assert.equal(missing[0].title, 'Reference not found online');
  assert.equal(missing[0].kind, 'citation');
});

test('a DOI missing from the entry is offered with one click', () => {
  const { text, entry } = placed('LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444.');
  const [issue] = findingsFor(entry, { outcome: 'found', record: NATURE });
  assert.equal(issue.title, 'DOI missing');
  assert.equal(issue.repairs[0].label, 'Add the DOI');
  assert.ok(applyRepair(text, issue.repairs[0]).endsWith('436–444. https://doi.org/10.1038/nature14539'));
});

test('a DOI nobody knows, and a DOI that is another work', () => {
  const unknown = placed('Doe, J. (2020). A made up paper title. Journal. https://doi.org/10.9999/not-real');
  const [notFound] = findingsFor(unknown.entry, { outcome: 'not-found', record: null });
  assert.equal(notFound.title, 'DOI not found');
  assert.equal(unknown.text.slice(notFound.start, notFound.end), '10.9999/not-real');

  const wrong = placed('Doe, J. (2015). Gardening for beginners in small spaces. Journal. doi:10.1038/nature14539');
  const [other] = findingsFor(wrong.entry, { outcome: 'found', record: NATURE });
  assert.equal(other.title, 'DOI belongs to a different work');
  assert.ok(other.message.includes('“Deep learning” (2015)'));
});

test('a registered DOI with no record, and a web page not found, raise nothing', () => {
  const zenodo = placed('Doe, J. (2020). A dataset of many things. Zenodo. https://doi.org/10.5281/zenodo.1234');
  assert.deepEqual(findingsFor(zenodo.entry, { outcome: 'registered', record: null }), []);
  const web = placed('World Health Organization. (2020). Coronavirus disease advice for all. https://www.who.int/emergencies');
  assert.deepEqual(findingsFor(web.entry, { outcome: 'not-found', record: null }), []);
});

test('says so when Semantic Scholar did not answer', () => {
  const { entry } = placed('Khan, A. (2021). Quantum gardening for submarine llamas. Journal.');
  const [issue] = findingsFor(entry, { outcome: 'not-found', record: null, unanswered: ['semanticscholar'] });
  assert.ok(issue.message.startsWith('CrossRef has no work with this title, and Semantic Scholar did not answer.'));
});

test('a different first author, and a title that is close but not the same', () => {
  const author = placed('Bengio, Y. (2016). Deep residual learning for image recognition. CVPR. doi:10.1109/cvpr.2016.90');
  const authorIssues = findingsFor(author.entry, { outcome: 'found', record: RESNET });
  assert.deepEqual(authorIssues.map((issue) => issue.title), ['First author differs from the published record']);
  assert.ok(authorIssues[0].message.includes('He, Zhang, Ren et al.'));

  const title = placed('He, K. (2016). Deep residual learning for picture recognition tasks. CVPR. doi:10.1109/cvpr.2016.90');
  const titleIssues = findingsFor(title.entry, { outcome: 'found', record: RESNET });
  assert.deepEqual(titleIssues.map((issue) => issue.title), ['Title differs from the published record']);
});

test('a year in print is as good as the year online', () => {
  const record = fromCrossref({ DOI: '10.1000/x', title: ['A long enough title here'], author: [{ family: 'Doe' }], issued: { 'date-parts': [[2015]] }, 'published-print': { 'date-parts': [[2016]] } });
  const { entry } = placed('Doe, J. (2016). A long enough title here. Journal. doi:10.1000/x');
  assert.deepEqual(findingsFor(entry, { outcome: 'found', record }), []);
});
