/**
 * Sharing between accounts: keys, and the clean-up of text that arrives from
 * somebody else. Run with `npm run test:accounts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createAccountKey, createDocumentKey, lockFor, openAccountKey, openOwnerKey, openPart, safetyCode, sealOwnerKey,
  sealPart, unlockDocumentKey,
} from '../src/share/accountKeys.js';
import { findPlace } from '../src/share/commentPlaces.js';
import { CONTEXT, MAX_COMMENT, MAX_QUOTE, openThreads, resealComments, sealComment } from '../src/share/comments.js';
import {
  createLinkRecord, lockForLink, MAX_NAME, openLinkName, openLinkSecret, openSecret, secretFromText, secretToText, unlockWithLink,
} from '../src/share/linkKeys.js';
import { createVault, unlockWithPassphrase } from '../src/storage/vault.js';
import { allowedStyle, allowedUrl } from '../src/storage/html.js';

const TEXT = '<p>The sample size was 120 students.</p>';

async function vaultKey() {
  const { record } = await createVault('a made-up test password');
  return unlockWithPassphrase(record, 'a made-up test password');
}

test('a document key locked for one account opens the title and the text', async () => {
  const vault = await vaultKey();
  const account = await createAccountKey(vault);
  const documentKey = await createDocumentKey();
  const [title, text, wrapped] = await Promise.all([
    sealPart(documentKey, 'title', 'Chapter 3 — نتائج'),
    sealPart(documentKey, 'text', TEXT),
    lockFor(account.publicKey, documentKey),
  ]);

  const opened = await unlockDocumentKey(await openAccountKey(vault, account), wrapped);
  assert.equal(await openPart(opened, 'title', title), 'Chapter 3 — نتائج');
  assert.equal(await openPart(opened, 'text', text), TEXT);
});

test('another account cannot unlock it', async () => {
  const [vaultA, vaultB] = await Promise.all([vaultKey(), vaultKey()]);
  const [a, b] = await Promise.all([createAccountKey(vaultA), createAccountKey(vaultB)]);
  const wrapped = await lockFor(a.publicKey, await createDocumentKey());
  await assert.rejects(unlockDocumentKey(await openAccountKey(vaultB, b), wrapped));
  await assert.rejects(openAccountKey(vaultB, a), 'the private key needs its own vault key');
});

test('the server cannot swap a public key, or the owner’s copy of a document key', async () => {
  const vault = await vaultKey();
  const [account, servers] = await Promise.all([createAccountKey(vault), createAccountKey(await vaultKey())]);
  await assert.rejects(openAccountKey(vault, { ...account, publicKey: servers.publicKey }));

  const documentKey = await createDocumentKey();
  const ownerKey = await sealOwnerKey(vault, 'doc-a', documentKey);
  const text = await sealPart(await openOwnerKey(vault, 'doc-a', ownerKey), 'text', TEXT);
  assert.equal(await openPart(documentKey, 'text', text), TEXT);
  assert.equal(Buffer.from(ownerKey, 'base64').length, 60, 'the size the API expects');
  await assert.rejects(openOwnerKey(vault, 'doc-b', ownerKey), 'it belongs to one document');
  await assert.rejects(openOwnerKey(vault, 'doc-a', await lockFor(account.publicKey, await createDocumentKey())));
});

test('what the server stores holds nothing readable', async () => {
  const account = await createAccountKey(await vaultKey());
  const documentKey = await createDocumentKey();
  const stored = JSON.stringify({
    account,
    title: await sealPart(documentKey, 'title', 'Secret title'),
    text: await sealPart(documentKey, 'text', TEXT),
    wrapped: await lockFor(account.publicKey, documentKey),
  });
  const decoded = Buffer.from(stored.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('latin1');
  for (const word of ['Secret', 'sample', 'students']) {
    assert.ok(!stored.includes(word) && !decoded.includes(word), word);
  }
});

test('a changed text, or a title passed off as the text, is refused', async () => {
  const key = await createDocumentKey();
  const sealed = await sealPart(key, 'text', TEXT);
  const bytes = Buffer.from(sealed.ciphertext, 'base64');
  bytes[3] ^= 1;
  await assert.rejects(openPart(key, 'text', { ...sealed, ciphertext: bytes.toString('base64') }));
  await assert.rejects(openPart(key, 'text', await sealPart(key, 'title', TEXT)));
});

test('a replaced document key does not open later text', async () => {
  const [before, after] = await Promise.all([createDocumentKey(), createDocumentKey()]);
  await assert.rejects(openPart(before, 'text', await sealPart(after, 'text', TEXT)));
});

const PLACE = { quote: 'sample size', before: 'The ', after: ' was 120' };
/** A sealed comment as the server lists it. */
const listed = ({ id, parentId = null, body }) => ({ id, parentId, body, author: { name: 'Sample Reader' } });

test('a comment and its answers open as one thread, and nothing in them is readable', async () => {
  const key = await createDocumentKey();
  const first = await sealComment(key, { text: '  Where is this from? — حوالہ؟ ', place: PLACE });
  const answer = await sealComment(key, { parentId: first.id, text: 'Added a citation.', place: PLACE });
  const stored = JSON.stringify([first, answer]);
  for (const word of ['Where', 'sample', 'citation', 'quote']) assert.ok(!stored.includes(word), word);

  const [thread, ...more] = await openThreads(key, [first, answer].map(listed));
  assert.equal(more.length, 0);
  assert.deepEqual([thread.text, thread.quote, thread.before, thread.after], ['Where is this from? — حوالہ؟', 'sample size', 'The ', ' was 120']);
  assert.deepEqual(thread.replies.map(({ text, quote }) => [text, quote]), [['Added a citation.', '']]);
});

test('a comment moved to another place, or from outside, opens as nothing', async () => {
  const key = await createDocumentKey();
  const [a, b] = await Promise.all(['One', 'Two'].map((text) => sealComment(key, { text, place: PLACE })));
  const texts = async (...comments) => (await openThreads(key, comments)).map(({ text }) => text);
  assert.deepEqual(await texts(listed(a), { ...listed(a), body: b.body }), ['One', null], 'another comment’s words');
  const [thread] = await openThreads(key, [listed(a), { ...listed(b), parentId: a.id }]);
  assert.equal(thread.replies[0].text, null, 'a comment turned into an answer');
  const odd = async (value) => ({ id: 'x', parentId: null, body: await sealPart(key, 'comment:x:', value) });
  assert.deepEqual(await texts(await odd('not json'), await odd('{"text":{"a":1}}'), await odd('null')), [null, null, null]);
  const [long] = await openThreads(key, [await odd(JSON.stringify({ text: 'x'.repeat(9000), quote: 'q'.repeat(9000), before: 5, after: 'a'.repeat(9000) }))]);
  assert.deepEqual([long.text.length, long.quote.length, long.before, long.after.length], [MAX_COMMENT, MAX_QUOTE, '', CONTEXT]);
});

test('comments follow the document to its new key; a damaged one does not stop that', async () => {
  const [before, after] = await Promise.all([createDocumentKey(), createDocumentKey()]);
  const first = listed(await sealComment(before, { text: 'Kept', place: PLACE }));
  const answer = { ...listed(await sealComment(before, { parentId: first.id, text: 'Also kept' })), parentId: first.id };
  const damaged = listed({ id: 'damaged-comment-1', body: { iv: first.body.iv, ciphertext: Buffer.alloc(40).toString('base64') } });
  const resealed = await resealComments(before, after, [first, answer, damaged]);
  assert.deepEqual(resealed.map(({ body }) => body === null), [false, false, true]);
  assert.notEqual(resealed[0].body.iv, first.body.iv);
  const [thread] = await openThreads(after, [{ ...first, ...resealed[0] }, { ...answer, ...resealed[1] }]);
  assert.deepEqual([thread.text, thread.quote, thread.replies[0].text], ['Kept', 'sample size', 'Also kept']);
  assert.equal((await openThreads(before, [{ ...first, ...resealed[0] }]))[0].text, null, 'the old key does not open it');
});

test('a comment finds its words again after the text changed, and nothing when they are gone', () => {
  const written = 'The survey was sent to 120 students.\nA total of 95 students answered.\nThe sample was 120 students.';
  const about = (quote, nth = 0, text = written) => {
    let start = text.indexOf(quote);
    for (let i = 0; i < nth; i += 1) start = text.indexOf(quote, start + 1);
    return { quote, before: text.slice(Math.max(0, start - CONTEXT), start), after: text.slice(start + quote.length, start + quote.length + CONTEXT) };
  };
  const words = (text, place) => { const at = findPlace(text, place); return at && [text.slice(at.start, at.end), at.start]; };

  assert.deepEqual(words(written, about('120 students')), ['120 students', 23]);
  assert.deepEqual(words(written, about('120 students', 1)), ['120 students', written.lastIndexOf('120')], 'the right one of two');
  const longer = `A new first line.\n${written}`;
  assert.deepEqual(words(longer, about('120 students', 1)), ['120 students', longer.lastIndexOf('120')], 'text was added before it');
  assert.equal(words(written.replace('95 students', '96 people'), about('95 students'))[0], '96 people', 'corrected between the same neighbours');
  assert.equal(words(written.replace('The survey', 'This survey'), about('The'))[0], 'This', 'also at the very start');
  assert.equal(words(written.replace('120 students.', 'twelve.').replace(/120 students\.$/, '95.'), about('120 students.', 1))[0], '95.', 'and at the very end');
  const moved = `The sample was 120 students.\nSomething else.\nThey say a total of 95 students answered it.`;
  assert.equal(words(moved, about('total of 95 students'))[0], 'total of 95 students', 'moved elsewhere');
  assert.equal(words('Another text about students.', about('students')), null, 'a short word somewhere else is not the place');
  assert.equal(words('Nothing of it is left.', about('95 students')), null);
  assert.equal(words(written, { quote: '', before: '', after: '' }), null, 'about the whole document');
  assert.equal(words('', about('95 students')), null);
});

test('the longest comment fits what the server takes', async () => {
  const key = await createDocumentKey();
  const wide = (count) => 'ں'.repeat(count);
  const { body } = await sealComment(key, { text: wide(MAX_COMMENT), place: { quote: wide(MAX_QUOTE), before: wide(CONTEXT), after: wide(CONTEXT) } });
  assert.ok(Buffer.from(body.ciphertext, 'base64').length <= 8 * 1024 + 16);
});

test('what stands in a link opens the document and the name, and nothing the server has can take its place', async () => {
  const vault = await vaultKey();
  const documentKey = await createDocumentKey();
  const record = await createLinkRecord(vault, 'doc-a', documentKey, '  Dr. Ahmed — ڈاکٹر ');
  const inAddress = secretToText(await openLinkSecret(vault, 'doc-a', record.secret));
  assert.match(inAddress, /^[0-9a-f]{32}$/, 'nothing in it that a chat program would cut off');

  const { key, token } = await openSecret(secretFromText(inAddress));
  assert.equal(await openLinkName(key, record.name), 'Dr. Ahmed — ڈاکٹر');
  const text = await sealPart(documentKey, 'text', TEXT);
  assert.equal(await openPart(await unlockWithLink(key, record.wrappedKey), 'text', text), TEXT);

  assert.equal(record.tokenHash, createHash('sha256').update(token).digest('base64'), 'as the server compares it');
  const size = (value) => Buffer.from(value, 'base64').length;
  assert.deepEqual([size(token), size(record.tokenHash), size(record.wrappedKey), size(record.secret)], [32, 32, 60, 44], 'the sizes the API expects');

  // The server knows the token during a request. It is not the key, and does not lead to it.
  const known = Buffer.from(token, 'base64');
  await assert.rejects(unlockWithLink(await crypto.subtle.importKey('raw', known, 'AES-GCM', false, ['decrypt']), record.wrappedKey));
  for (const guess of [known.subarray(0, 16), Buffer.from(record.tokenHash, 'base64').subarray(0, 16)]) {
    await assert.rejects(unlockWithLink((await openSecret(guess)).key, record.wrappedKey));
  }
  assert.ok(!JSON.stringify(record).includes(inAddress) && !JSON.stringify(record).includes('Ahmed'));
});

test('a link belongs to one document and one owner, and goes on with a new key', async () => {
  const [vault, other] = await Promise.all([vaultKey(), vaultKey()]);
  const [oldKey, newKey] = await Promise.all([createDocumentKey(), createDocumentKey()]);
  const [first, second] = await Promise.all(['One', 'x'.repeat(200)].map((name) => createLinkRecord(vault, 'doc-a', oldKey, name)));
  await assert.rejects(openLinkSecret(vault, 'doc-b', first.secret));
  await assert.rejects(openLinkSecret(other, 'doc-a', first.secret));

  const { key } = await openSecret(await openLinkSecret(vault, 'doc-a', first.secret));
  const { key: another } = await openSecret(await openLinkSecret(vault, 'doc-a', second.secret));
  await assert.rejects(unlockWithLink(another, first.wrappedKey), 'one link does not open what is locked for another');
  assert.equal((await openLinkName(another, second.name)).length, MAX_NAME);

  const text = await sealPart(newKey, 'text', TEXT);
  assert.equal(await openPart(await unlockWithLink(key, await lockForLink(key, newKey)), 'text', text), TEXT);
  await assert.rejects(openPart(await unlockWithLink(key, first.wrappedKey), 'text', text), 'the old one does not open what came later');
});

test('an address without a whole secret is no link', () => {
  for (const text of ['', 'abc', 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), `${'a'.repeat(32)} `, 'room=ABC123']) assert.equal(secretFromText(text), null, text);
  assert.equal(secretToText(secretFromText('00FF'.repeat(8))), '00ff'.repeat(8));
});

test('the name a comment from a link carries is sealed with it, stays with a new key, and has a limit', async () => {
  const [oldKey, newKey] = await Promise.all([createDocumentKey(), createDocumentKey()]);
  const author = { name: 'Someone with a link', viaLink: true };
  const { id, body } = await sealComment(oldKey, { text: 'Which year?', by: 'Dr. Ahmed' });
  assert.ok(!JSON.stringify(body).includes('Ahmed'));
  const [again] = await resealComments(oldKey, newKey, [{ id, body }]);
  const [thread] = await openThreads(newKey, [{ id, body: again.body, author, createdAt: '2026-12-24T10:00:00.000Z' }]);
  assert.equal(thread.by, 'Dr. Ahmed');
  const long = await sealComment(newKey, { text: 'x', by: 'y'.repeat(5000) });
  assert.ok((await openThreads(newKey, [{ ...long, author, createdAt: '2026-12-24T10:00:00.000Z' }]))[0].by.length <= 60);
});

test('a safety code is the same every time and different for every key', async () => {
  const vault = await vaultKey();
  const [a, b] = await Promise.all([createAccountKey(vault), createAccountKey(vault)]);
  assert.match(await safetyCode(a.publicKey), /^(\d{5} ){5}\d{5}$/);
  assert.equal(await safetyCode(a.publicKey), await safetyCode(a.publicKey));
  assert.notEqual(await safetyCode(a.publicKey), await safetyCode(b.publicKey));
});

test('only ordinary links survive', () => {
  for (const url of ['https://doi.org/10.1/x', 'http://a.b', 'mailto:a@b.pk', 'tel:+92300', '#refs', '/help', 'page.html']) {
    assert.ok(allowedUrl(url), url);
  }
  for (const url of [
    'javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'java\tscript:alert(1)',
    '\u0001javascript:alert(1)', 'vbscript:x', 'data:text/html,<script>', 'blob:https://x/1', 'file:///etc/passwd',
  ]) assert.ok(!allowedUrl(url), JSON.stringify(url));
});

test('only the styles the editor writes survive', () => {
  assert.equal(allowedStyle('color: rgb(1, 2, 3); font-family: "Times New Roman", serif;'), 'color: rgb(1, 2, 3); font-family: "Times New Roman", serif;');
  assert.equal(allowedStyle('text-align: center; margin-left: 0.5in; line-height: 1.5; min-width: 25px'), 'text-align: center; margin-left: 0.5in; line-height: 1.5; min-width: 25px;');
  assert.equal(allowedStyle('position: fixed'), '');
  for (const style of [
    'background-color: url(https://x/track.png)', 'position: fixed; top: 0', 'color: \\75rl(x)',
    'background: url(x)', 'color: expression(alert(1))', 'font-family: x/**/;behavior:url(x)', 'color: var(--x)',
  ]) assert.ok(!/url|fixed|expression|behavior|var|\\/.test(allowedStyle(style)), style);
});
