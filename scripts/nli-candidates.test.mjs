/**
 * nli-candidates.test.mjs — the pure candidate-selection math for S7, tested
 * with hand-built embedding vectors. No model, no network: `nli-candidates.js`
 * never imports Transformers.js, so this only ever exercises cosine
 * similarity, the similarity band, the cap, and the de-dup against issues the
 * deterministic checks already raised.
 *
 *   node --test scripts/nli-candidates.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { alreadyResolvedPairs, claimSentences, selectCandidates } from '../src/engine/nli-candidates.js';

/** A 2D unit vector whose cosine similarity to [1, 0] is exactly `sim`. */
function unit(sim) {
  return [sim, Math.sqrt(Math.max(0, 1 - sim * sim))];
}

const sentence = (index, start, end) => ({ index, start, end, text: `sentence ${index}` });

test('keeps a pair in the related-but-not-verbatim band', () => {
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const embeddings = [unit(1), unit(0.7)]; // similarity 0.7
  const candidates = selectCandidates({ sentences, embeddings });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].aIndex, 0);
  assert.equal(candidates[0].bIndex, 1);
});

test('drops a pair that is nearly identical — repetition() already covers that', () => {
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const embeddings = [unit(1), unit(0.99)];
  const candidates = selectCandidates({ sentences, embeddings });
  assert.equal(candidates.length, 0);
});

test('drops a pair that is not about the same thing at all', () => {
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const embeddings = [unit(1), unit(0.1)];
  const candidates = selectCandidates({ sentences, embeddings });
  assert.equal(candidates.length, 0);
});

test('drops a pair the deterministic pass already turned into an issue', () => {
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const embeddings = [unit(1), unit(0.8)]; // otherwise squarely in-band
  const deterministicIssues = [
    { kind: 'contradiction', start: 0, related: [{ start: 11 }] },
  ];
  const candidates = selectCandidates({ sentences, embeddings, deterministicIssues });
  assert.equal(candidates.length, 0);
});

test('a structure or citation issue does not count as already-resolved', () => {
  // Only contradiction/redundancy findings mean "an NLI pass would be redundant here."
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const embeddings = [unit(1), unit(0.8)];
  const deterministicIssues = [
    { kind: 'structure', start: 0, related: [{ start: 11 }] },
  ];
  const candidates = selectCandidates({ sentences, embeddings, deterministicIssues });
  assert.equal(candidates.length, 1);
});

test('keeps the highest-similarity candidates when there are more than the cap', () => {
  const sentences = [0, 1, 2, 3].map((i) => sentence(i, i * 20, i * 20 + 10));
  const embeddings = [unit(1), unit(0.9), unit(0.8), unit(0.6)];
  const candidates = selectCandidates({ sentences, embeddings, cap: 2 });
  assert.equal(candidates.length, 2);
  assert.ok(candidates[0].similarity >= candidates[1].similarity);
});

test('alreadyResolvedPairs maps issue offsets back to sentence indices', () => {
  const sentences = [sentence(0, 0, 10), sentence(1, 11, 21)];
  const issues = [{ kind: 'redundancy', start: 2, related: [{ start: 15 }] }];
  const resolved = alreadyResolvedPairs(sentences, issues);
  assert.ok(resolved.has('0-1'));
});

/**
 * A document the way textmap.js hands it to the engine: one line per block,
 * and an outline line `level<TAB>start<TAB>end<TAB>title` per heading.
 */
function documentOf(blocks) {
  let text = '';
  const outline = [];
  for (const block of blocks) {
    if (text) text += '\n';
    if (typeof block === 'string') {
      text += block;
    } else {
      outline.push([block.level ?? 1, text.length, text.length + block.heading.length, block.heading].join('\t'));
      text += block.heading;
    }
  }
  return { text, outline: outline.join('\n') };
}

test('claimSentences leaves out headings and the reference list, and keeps each sentence its number', () => {
  const { text, outline } = documentOf([
    { heading: 'Introduction' },
    'Longer opening hours increased the number of students visiting the library.',
    { heading: '2. Results', level: 2 },
    'Fewer students came to the library after the change.',
    { heading: 'References' },
    'LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444.',
    '[2] A. Khan, "Boiling water," Journal of Heat, 2021.',
    { heading: 'Appendix' },
    'The survey ran for two weeks.',
  ]);
  const kept = claimSentences(text, outline);
  assert.deepEqual(kept.map((s) => s.text), [
    'Longer opening hours increased the number of students visiting the library.',
    'Fewer students came to the library after the change.',
    'The survey ran for two weeks.',
  ]);
  // The same numbers as every other card: "Introduction" is sentence 1.
  assert.deepEqual(kept.slice(0, 2).map((s) => s.index), [1, 4]);
  assert.ok(kept[2].index > 5, "the reference list and the headings still count");
  assert.equal(text.slice(kept[2].start, kept[2].end), 'The survey ran for two weeks.');
});

test('claimSentences without an outline keeps every sentence', () => {
  const text = 'Introduction\nThe library opened later. Fewer students came.';
  assert.deepEqual(claimSentences(text).map((s) => s.text), ['Introduction', 'The library opened later.', 'Fewer students came.']);
});
