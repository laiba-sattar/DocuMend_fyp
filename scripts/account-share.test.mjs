/**
 * Sharing between accounts: keys, and the clean-up of text that arrives from
 * somebody else. Run with `npm run test:accounts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAccountKey, createDocumentKey, lockFor, openAccountKey, openOwnerKey, openPart, safetyCode, sealOwnerKey,
  sealPart, unlockDocumentKey,
} from '../src/share/accountKeys.js';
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
