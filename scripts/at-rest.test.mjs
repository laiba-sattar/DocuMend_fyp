/**
 * at-rest.test.mjs — text encrypted inside the browser (S3): sealed records
 * show nothing readable, the migration can be cut off at any point without
 * losing a word, and the activity log notices edits.
 *
 *   node --test scripts/at-rest.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, unlockWithPassphrase } from '../src/storage/vault.js';
import {
  copyFields, isForeign, isPlain, openText, plainFields, sealAll, sealFields, textLength,
} from '../src/storage/textSeal.js';
import { GENESIS, chainIsIntact, linkEntry } from '../src/storage/auditChain.js';

const PASS = 'correct horse battery staple';
const newKey = async () => unlockWithPassphrase((await createVault(PASS)).record, PASS);
const key = await newKey();
const otherKey = await newKey();

const TEXT = '<p>Chapter 1: the lab budget is PKR 45,000. اردو متن 🧪</p>';

/** Stands in for a Dexie table; `failAfter` makes it stop like a closed tab, after that many writes. */
function table(records, { failAfter = Infinity, onRead } = {}) {
  const rows = new Map(records.map((row) => [row.id, { ...row }]));
  let writes = 0;
  return {
    rows,
    plainIds: async () => [...rows.values()].filter(isPlain).map((row) => row.id),
    read: async (id) => {
      const row = rows.get(id) && { ...rows.get(id) };
      onRead?.(id, rows);
      return row;
    },
    replace: async (id, expected, fields) => {
      if (writes >= failAfter) throw new Error('tab closed');
      const now = rows.get(id);
      if (!isPlain(now) || now.content !== expected) return false;
      rows.set(id, { ...now, ...fields });
      writes += 1;
      return true;
    },
  };
}

const documents = () => Array.from({ length: 5 }, (_, i) => ({
  id: `d${i}`, title: `Chapter ${i}`, updatedAt: 1000 + i, content: `<p>secret words number ${i}</p>`,
}));

test('a sealed record shows no readable text and opens back unchanged', async () => {
  const record = { id: 'a', title: 'Thesis', ...(await sealFields(key, TEXT)) };
  const stored = JSON.stringify(record);
  assert.equal(record.content, '');
  for (const word of ['Chapter 1', 'budget', '45,000', 'اردو']) assert.ok(!stored.includes(word), word);
  assert.equal(await openText(key, record), TEXT);
  assert.equal(textLength(record), TEXT.length);
});

test('the same text is sealed differently every time', async () => {
  const [a, b] = [await sealFields(key, TEXT), await sealFields(key, TEXT)];
  assert.notEqual(a.sealed.iv, b.sealed.iv);
  assert.notEqual(a.sealed.ciphertext, b.sealed.ciphertext);
});

test('a plain record still opens, and empty text is not sealed', async () => {
  assert.equal(await openText(key, { content: TEXT }), TEXT);
  assert.equal(await openText(key, {}), '');
  assert.deepEqual(await sealFields(key, ''), plainFields(''));
});

test('text sealed by another account is named as such, not called damaged', async () => {
  const record = await sealFields(key, TEXT);
  assert.equal(await isForeign(otherKey, record), true);
  assert.equal(await isForeign(key, record), false);
  await assert.rejects(() => openText(otherKey, record), { code: 'other_account' });
});

test('damaged text is refused rather than shown wrong', async () => {
  const record = await sealFields(key, TEXT);
  const flipped = record.sealed.ciphertext[10] === 'A' ? 'B' : 'A';
  record.sealed.ciphertext = record.sealed.ciphertext.slice(0, 10) + flipped + record.sealed.ciphertext.slice(11);
  await assert.rejects(() => openText(key, record), { code: 'unreadable' });
});

test('a version copied from a sealed document opens without sealing it again', async () => {
  const doc = { id: 'a', title: 'Thesis', ...(await sealFields(key, TEXT)) };
  const version = { id: 'v', docId: 'a', ...copyFields(doc) };
  assert.equal(await openText(key, version), TEXT);
  assert.deepEqual(copyFields({ content: TEXT }), { content: TEXT });
});

test('the migration seals every document and changes nothing else about it', async () => {
  const before = documents();
  const store = table(before);
  assert.equal(await sealAll(key, store), 5);
  for (const doc of before) {
    const now = store.rows.get(doc.id);
    assert.equal(await openText(key, now), doc.content);
    assert.equal(now.title, doc.title);
    assert.equal(now.updatedAt, doc.updatedAt);
    assert.equal(now.content, '');
  }
  assert.equal(await sealAll(key, store), 0, 'a second run has nothing to do');
});

test('the tab closing at any point loses nothing, and the next run finishes', async () => {
  const before = documents();
  for (let stopAt = 0; stopAt < before.length; stopAt += 1) {
    const store = table(before, { failAfter: stopAt });
    await assert.rejects(() => sealAll(key, store), /tab closed/);
    const sealed = [...store.rows.values()].filter((row) => row.sealed).length;
    assert.equal(sealed, stopAt);
    for (const doc of before) assert.equal(await openText(key, store.rows.get(doc.id)), doc.content);

    const reopened = table([...store.rows.values()]);
    assert.equal(await sealAll(key, reopened), before.length - stopAt);
    for (const doc of before) assert.equal(await openText(key, reopened.rows.get(doc.id)), doc.content);
  }
});

test('something typed while the migration runs is never overwritten', async () => {
  const store = table(documents(), {
    onRead: (id, rows) => { if (id === 'd2') rows.set(id, { ...rows.get(id), content: '<p>typed just now</p>' }); },
  });
  assert.equal(await sealAll(key, store), 4);
  assert.equal(store.rows.get('d2').content, '<p>typed just now</p>');
});

test('a document deleted while the migration runs stays deleted', async () => {
  const store = table(documents(), { onRead: (id, rows) => { if (id === 'd1') rows.delete('d3'); } });
  assert.equal(await sealAll(key, store), 4);
  assert.equal(store.rows.has('d3'), false);
});

test('a long document survives the round trip', async () => {
  const long = `<p>${'A hundred thousand words. '.repeat(40_000)}</p>`;
  assert.equal(await openText(key, await sealFields(key, long)), long);
});

test('the activity log notices an entry that was changed, removed or reordered', async () => {
  const log = [];
  for (const [i, event] of ['sign-in', 'unlock', 'export', 'sign-out'].entries()) {
    log.push(await linkEntry(log.at(-1)?.hash ?? GENESIS, { at: 1000 + i, userId: 'u1', event, docId: 'd1', detail: 'docx' }));
  }
  assert.equal(await chainIsIntact(log), true);
  assert.equal(await chainIsIntact([]), true);
  assert.equal(await chainIsIntact(log.map((e, i) => (i === 2 ? { ...e, detail: 'txt' } : e))), false);
  assert.equal(await chainIsIntact(log.filter((_, i) => i !== 1)), false);
  assert.equal(await chainIsIntact([log[1], log[0], log[2], log[3]]), false);
});
