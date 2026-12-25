/**
 * What leaves the browser, and what must not: encrypted sync between two
 * devices, sharing between accounts, sending by room code or file, and
 * working without a connection. Every device is a browser of its own
 * (scripts/test-kit/browser.mjs). Needs Chrome or Edge.
 * Run with `npm run test:sharing`.
 */
import { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './test-kit/browser.mjs';

const app = await startApp('sharing');
after(() => app.close());

const member = app.test('member');
const visitor = app.test('person');

const SECRET = 'a made-up sync password';
const onServer = () => app.api.database.everything();
const textOf = (page) => page.run(() => document.querySelector('.ProseMirror')?.innerText.trim() ?? '');
const showsText = (page, words) => page.waitFor((text) => document.querySelector('.ProseMirror')?.innerText.includes(text), words);
/** Everything this browser holds, as it is written on the disk. */
const inBrowser = (page) => page.run(async () => {
  const { db } = window.parts('storage/db');
  return JSON.stringify([await Promise.all(db.tables.map((table) => table.toArray())), { ...localStorage }, { ...sessionStorage }]);
});
/** Waits until the account's list holds every document of this browser. */
const listed = (page) => page.waitFor(async () => (await window.parts('storage/db').db.syncQueue.count()) === 0);
/** Turns sync on without going through Settings. Gives the backup code. */
async function protect(page) {
  await listed(page);
  return page.run((secret) => window.parts('sync/vaultSetup').setUpSync(secret), SECRET);
}
const unlock = (page) => page.run((secret) => window.parts('sync/vaultSetup').unlockSync(secret), SECRET);
/** The text of a document and of all its versions in this browser. */
const allText = (page, id) => page.run(async (doc) => {
  const { getVersionText, listVersions } = window.parts('storage/versions');
  const { content } = await window.parts('storage/documents').getDocument(doc);
  return [content, ...await Promise.all((await listVersions(doc)).map(getVersionText))].join(' ');
}, id);
/** As coming back to the tab does: the page looks for news at once, not on its next round. */
const look = (page) => page.run(() => { document.dispatchEvent(new Event('visibilitychange')); });

/** A second device of the same account. */
async function device(open, account) {
  const page = await open('person');
  await app.signIn(page, account);
  return page;
}
/** Waits until the server has an encrypted copy of this document, at least this new. */
/** Waits until this browser has the text of the document. */
const arrived = (page, id) => page.waitFor(async (doc) => {
  const record = await window.parts('storage/db').db.documents.get(doc);
  return record && window.parts('storage/textSeal').textLength(record) > 0;
}, id);
/** Makes some requests of this page slow, as the free server is after a pause. */
const slow = (page, method, ending, ms) => page.run((kind, end, delay) => {
  const real = window.fetch;
  window.fetch = async (url, options) => {
    if ((options?.method ?? 'GET') === kind && new RegExp(end).test(String(url))) await new Promise((resolve) => { setTimeout(resolve, delay); });
    return real(url, options);
  };
}, method, ending, ms);
const uploaded = (page, id, version = 1) => page.waitFor(async (doc, wanted) => (await window.parts('storage/db').db.blobMeta.get(doc))?.version >= wanted, id, version);

describe('encrypted sync', { concurrency: 4 }, () => {
  member('turning it on: the passwords must match, be long enough, and the backup code be saved', async (page) => {
    const id = await page.seed('Chapter one', '<p>The hidden sentence.</p>');
    await listed(page);
    await page.go('/settings');
    await page.fill('#vault-pass', SECRET);
    await page.fill('#vault-confirm', 'another one entirely');
    await page.click('Turn on sync');
    await page.sees("Those two passwords don't match.");
    await page.fill('#vault-pass', 'short');
    await page.fill('#vault-confirm', 'short');
    await page.click('Turn on sync');
    await page.sees('at least 12 characters');
    await page.fill('#vault-pass', SECRET);
    await page.fill('#vault-confirm', SECRET);
    await page.click('Turn on sync');
    await page.sees('This is your backup code');
    assert.ok(await page.run(() => [...document.querySelectorAll('button')].find((node) => node.innerText.trim() === 'Done').disabled));
    await page.click("I've saved this backup code");
    await page.click('Done');
    await page.sees('Sync is on');
    await uploaded(page, id);
  });

  member('afterwards neither this browser nor the server holds readable text, the password or the code', async (page) => {
    const id = await page.seed('Chapter one', '<p>The hidden sentence.</p>');
    await page.run((doc) => window.parts('storage/versions').createVersion(doc, { label: 'First' }), id);
    assert.ok((await inBrowser(page)).includes('hidden sentence'), 'before: readable here');
    const code = await protect(page);
    await uploaded(page, id);
    for (const [where, everything] of Object.entries({
      'this browser': await inBrowser(page), 'the server': onServer(), 'what was sent': JSON.stringify(page.requests),
    })) {
      for (const secret of ['hidden sentence', SECRET, code]) assert.ok(!everything.includes(secret), `${where} holds “${secret}”`);
    }
    await page.edit(id);
    assert.equal(await textOf(page), 'The hidden sentence.');
  });

  member('a second device sees the list at once, and the text after the sync password', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>Written on the laptop.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await phone.go('/documents');
    await phone.sees('Chapter one');
    await phone.sees('On another device');
    assert.ok(!(await inBrowser(phone)).includes('laptop'));
    await phone.go(`/editor?doc=${id}`);
    await phone.click('Unlock sync');
    await phone.at('/settings');
    await phone.fill('#vault-secret', 'not the password');
    await phone.click('Unlock');
    await phone.sees("That password didn't work.");
    await phone.fill('#vault-secret', SECRET);
    await phone.click('Unlock');
    await phone.sees('Sync is on');
    await arrived(phone, id);
    await phone.go(`/editor?doc=${id}`);
    await showsText(phone, 'Written on the laptop.');
  });

  member('a document opened on the second device while its text is still coming is not shown as empty', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>Written on the laptop.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await slow(phone, 'GET', '/blob$', 2500);
    await unlock(phone);
    await phone.waitFor((doc) => window.parts('storage/documents').hasDocument(doc), id);
    await phone.go(`/editor?doc=${id}`);
    await arrived(phone, id);
    await showsText(phone, 'Written on the laptop.');
    await phone.click('.ProseMirror');
    await phone.type('x');
    await uploaded(phone, id, 2);
    assert.match(await textOf(phone), /Written on the laptop\./);
  });

  member('the encrypted copy is sent even when the document reaches the list a little later', async (page) => {
    await slow(page, 'PUT', '/documents/[^/]+$', 4000);
    const id = await page.seed('Chapter one', '<p>Made a moment ago.</p>');
    await page.run((secret) => window.parts('sync/vaultSetup').setUpSync(secret), SECRET);
    await uploaded(page, id);
  });

  member('the backup code opens the documents when the password is forgotten', async (page, open) => {
    await page.seed('Chapter one', '<p>Words.</p>');
    const code = await protect(page);
    const phone = await device(open, page.account);
    await phone.go('/settings');
    await phone.click('Forgot your password? Use your backup code');
    await phone.fill('#vault-secret', 'not a code');
    await phone.click('Unlock');
    await phone.sees('not in the right format');
    await phone.fill('#vault-secret', code);
    await phone.click('Unlock');
    await phone.sees('Sync is on');
  });

  member('locking this device closes the text until the password is given again', async (page) => {
    const id = await page.seed('Chapter one', '<p>Behind the lock.</p>');
    await protect(page);
    await page.go('/settings');
    await page.click('Lock this device');
    await page.sees('Your documents are locked');
    await page.go(`/editor?doc=${id}`);
    await page.waitFor(() => document.querySelector('#unlock-secret') || /This document is locked/.test(document.body.innerText));
    if (!await page.run(() => Boolean(document.querySelector('#unlock-secret')))) await page.click('.editor-empty-note button');
    await page.click('Not now');
    assert.ok(!(await textOf(page)).includes('Behind'));
    await page.click('.editor-empty-note button');
    await page.fill('#unlock-secret', SECRET);
    await page.press('Enter');
    await showsText(page, 'Behind the lock.');
  });

  member('a tab left alone for 15 minutes locks itself and hides the text', async (page) => {
    const id = await page.seed('Chapter one', '<p>Left on the desk.</p>');
    await protect(page);
    await page.edit(id);
    await showsText(page, 'Left on the desk.');
    // The page's clock is moved on, rather than waiting a quarter of an hour.
    const later = (minutes) => page.run((ms) => {
      window.realNow ??= Date.now;
      Date.now = () => window.realNow() + ms;
    }, minutes * 60 * 1000);
    await later(14);
    await page.press('End'); // used after 14 minutes: the count starts again
    await new Promise((resolve) => { setTimeout(resolve, 11000); }); // one more check has run
    assert.match(await textOf(page), /Left on the desk\./);
    await later(30); // then 16 minutes untouched
    await page.sees('This document is locked');
    assert.equal(await textOf(page), '');
    const events = await page.run(async () => (await window.parts('storage/auditLog').listEvents(5)).map((entry) => `${entry.event} ${entry.detail}`));
    assert.ok(events.includes('lock idle'), events.join(', '));
    await page.click('.editor-empty-note button');
    await page.fill('#unlock-secret', SECRET);
    await page.press('Enter');
    await showsText(page, 'Left on the desk.');
    // An old version open in Version history is put away too.
    await page.run((doc) => window.parts('storage/versions').createVersion(doc, { label: 'First' }), id);
    await page.go(`/version?doc=${id}`);
    await page.click('[title="Preview v1"]');
    await page.waitFor(() => document.querySelector('.history-preview-body')?.innerText.includes('Left on the desk.'));
    await later(60);
    await page.waitFor(() => !document.querySelector('.history-preview-body'));
  });

  member('a change made on one device reaches the other', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>First text.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await unlock(phone);
    await arrived(phone, id);
    await phone.edit(id);
    await phone.click('.ProseMirror');
    await phone.press('End');
    await phone.type(' And more from the phone.');
    await uploaded(phone, id, 2);
    await page.reload();
    await page.go(`/editor?doc=${id}`);
    // Taken in before the editor opened it, or announced on the page if it was already open.
    await page.waitFor(() => /And more from the phone|changed this document/.test(document.body.innerText));
    if (!(await textOf(page)).includes('And more from the phone')) await page.click('Load their version');
    await showsText(page, 'And more from the phone.');
  });

  member('a document that is not open takes the newer copy when the tab is looked at again', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>First text.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await unlock(phone);
    await arrived(phone, id);
    await phone.run((doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>First text. From the phone.</p>' }), id);
    await uploaded(phone, id, 2);
    await look(page);
    await uploaded(page, id, 2);
    assert.match(await allText(page, id), /From the phone/);
    // The laptop's text was the copy the server had before: it is not kept again as a version.
    assert.equal(await page.run((doc) => window.parts('storage/versions').listVersions(doc).then((list) => list.length), id), 0);
    await page.go(`/editor?doc=${id}`);
    await showsText(page, 'From the phone.');
  });

  member('writing on in an older copy does not wipe out what the other device wrote', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>First text.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await unlock(phone);
    await arrived(phone, id);
    await phone.run((doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>First text. More from the phone.</p>' }), id);
    await uploaded(phone, id, 2);
    await page.edit(id);
    await page.click('.ProseMirror');
    await page.type('Laptop. ');
    await page.sees('changed this document'); // the server refused the older copy
    await page.type('Again. ');
    await page.waitFor(async (doc) => (await window.parts('storage/documents').getDocument(doc)).content.includes('Again.'), id);
    await page.run(() => window.parts('sync/blobs').drainBlobs());
    const onTheServer = () => app.api.database.rowsOf('DocumentBlob').find((row) => row.docId === id).version;
    assert.equal(onTheServer(), 2, 'nothing of the older copy is sent');
    await page.click('Load their version');
    await showsText(page, 'More from the phone.');
    const kept = await allText(page, id);
    assert.match(kept, /More from the phone/);
    assert.match(kept, /Laptop\. Again\./);
    await page.click('.ProseMirror');
    await page.press('End');
    await page.type(' Then more.');
    await uploaded(page, id, 3);
    assert.equal(onTheServer(), 3);
  });

  member('when both devices changed the same document, no text is lost', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>First text.</p>');
    await protect(page);
    await uploaded(page, id);
    const phone = await device(open, page.account);
    await unlock(phone);
    await arrived(phone, id);
    const change = (where, html) => where.run((doc, content) => window.parts('storage/documents').updateDocument(doc, { content }), id, html);
    await change(page, '<p>From the laptop.</p>');
    await uploaded(page, id, 2);
    await change(phone, '<p>From the phone.</p>');
    await uploaded(phone, id, 2);
    const kept = await allText(phone, id);
    assert.match(kept, /From the laptop/);
    assert.match(kept, /From the phone/);
  });
});

describe('sharing between accounts', { concurrency: 4 }, () => {
  /** Two accounts that can share, and a document of the first one shared with the second. */
  async function sharing(page, open, permission, text = '<p>For your eyes.</p>') {
    const reader = await open('member', 'Reading Person');
    await Promise.all([protect(page), protect(reader)]);
    await reader.run(() => window.parts('share/sharedDocs').setReceiving(true));
    const id = await page.seed('Shared chapter', text);
    await page.go(`/share?doc=${id}`);
    await page.fill('#people-email', reader.account.email);
    if (permission === 'EDIT') await page.choose('#people-permission', 'EDIT');
    await page.click('.people-form button[type=submit]');
    await page.sees('Their safety code is');
    const code = await page.run(() => document.querySelector('.people-code').innerText);
    await page.click('.people-confirm .people-go');
    await page.waitFor(() => document.querySelector('.people-list'));
    return { reader, id, code };
  }
  /** From the list. To view it opens on a page of its own, to change it in the editor. */
  async function openShared(reader, address = '/shared') {
    await reader.go('/documents');
    await reader.click('Shared with me');
    await reader.click('.shared-row');
    await reader.at(address);
    await shown(reader);
  }
  const shown = (reader) => reader.waitFor(() => document.querySelector('.ProseMirror')?.innerText.trim() && !document.querySelector('.shared-body[hidden], .editor-paper.is-disabled'));
  const saveLine = (reader) => reader.run(() => document.querySelector('.editor-save-line')?.innerText ?? '');
  const saved = (reader) => reader.waitFor(() => /^Saved ·/.test(document.querySelector('.editor-save-line')?.innerText.trim()));

  member('view only: the other person reads it, cannot type in it, and it is not kept in their browser', async (page, open) => {
    const { reader, code } = await sharing(page, open, 'VIEW');
    await openShared(reader);
    assert.equal(await textOf(reader), 'For your eyes.');
    await reader.sees('Can view');
    await reader.click('.ProseMirror');
    await reader.type('I should not be able to.');
    assert.equal(await textOf(reader), 'For your eyes.');
    assert.ok(!(await inBrowser(reader)).includes('For your eyes'));
    assert.ok(!onServer().includes('For your eyes'), 'the server cannot read the text');
    assert.ok(!JSON.stringify(app.api.database.rowsOf('SharedDocument')).includes('Shared chapter'), 'nor the title it passes on');
    const theirs = await reader.run(async () => (await window.parts('share/sharedDocs').receiving()).code);
    assert.equal(code, theirs, 'both see the same safety code');
  });

  member('a change by the owner reaches the other person; stopping the share closes it', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'VIEW');
    await openShared(reader);
    await page.run((doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>A newer text.</p>' }), id);
    await page.waitFor(async (doc) => (await window.parts('storage/db').db.shares.get(doc)).revision >= 2, id);
    await look(reader);
    await showsText(reader, 'A newer text.');
    await page.click('.people-remove');
    await page.asked(/Stop sharing/);
    await page.waitFor(() => !document.querySelector('.people-list'));
    await look(reader);
    await reader.sees('not shared with you any more');
    assert.equal(await textOf(reader), '');
  });

  member('someone who may edit changes it in the editor; the owner loads that, and the old text stays in the versions', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'EDIT', '<p>For your eyes.</p><h1>References</h1><p>Smith, J. (2020). Reading closely. Journal of Eyes, 4(2), 1–9. https://doi.org/10.1000/eyes</p>');
    const lookedUp = [];
    await reader.standIn(['https://api.crossref.org/*', 'https://doi.org/*', 'https://api.semanticscholar.org/*'], ({ url }) => { lookedUp.push(url); return {}; });
    await reader.run(() => window.parts('settings/preferences').setPreference('referenceLookup', true));
    const own = await reader.seed('My own chapter', '<p>My own words.</p>');
    await page.edit(id);

    // It opens in the editor, with everything there that can be done to the text.
    await openShared(reader, '/editor');
    assert.match(await saveLine(reader), /^Saved · .+ · Shared by Sample Writer$/);
    assert.equal(await reader.run(() => document.querySelector('.editor-document-select').innerText.includes('Shared chapter')), true);
    await reader.click('.ProseMirror p');
    await reader.press('End');
    await reader.type(' Now with a remark.');
    await reader.sees('Not saved yet');
    await reader.select('remark');
    await reader.press('Control+b');
    await saved(reader);
    await reader.click('Review');
    await reader.click('Comment');
    await reader.type('Is this enough?');
    await reader.click('.comment-send');
    await reader.waitFor(() => document.querySelector('.comment-mark')?.innerText === 'remark');

    // Not what belongs to its owner, and none of it stays in this browser.
    await reader.click('File');
    const menu = await reader.run(() => document.querySelector('.editor-file-menu').innerText);
    for (const theirs of ['Save as', 'Save version', 'Make a copy', 'Rename', 'Move to folder', 'Document details', 'Delete document']) assert.ok(!menu.includes(theirs), theirs);
    assert.match(menu, /Export[^]*Remove from my list/);
    await reader.press('Escape');
    assert.equal(await reader.run(() => document.querySelectorAll('.editor-done-action, .editor-share-action, .editor-topbar [aria-label="Version history"]').length), 0);
    await reader.press('Control+Shift+s');
    await reader.sees('Not available for a shared document.');
    await reader.click('Privacy');
    await reader.sees('Shared by Sample Writer');
    await new Promise((resolve) => { setTimeout(resolve, 5000); }); // longer than the reference check waits
    assert.deepEqual(lookedUp, [], 'the switch of the reader does not speak for the owner’s references');
    const kept = await inBrowser(reader);
    assert.ok(!kept.includes('Now with a') && !kept.includes('Shared chapter'));
    assert.ok(!onServer().includes('Now with a'));

    await page.run(() => window.parts('share/sharedDocs').checkShare(new URLSearchParams(location.search).get('doc')));
    await page.click('Load their version');
    await showsText(page, 'Now with a remark.');
    assert.equal(await page.run(() => document.querySelector('.ProseMirror strong').innerText), 'remark');
    assert.match(await allText(page, id), /For your eyes\.</);

    // An address from before leads to the same place, and one's own documents are where they were.
    const share = await reader.run(() => new URLSearchParams(location.search).get('shared'));
    await reader.go('/documents');
    await reader.go(`/shared?id=${share}`);
    await reader.at('/editor');
    await shown(reader);
    await reader.click('.ProseMirror p');
    await reader.type('Quickly: ');
    await reader.choose('.editor-document-select select', own); // before the pause that saves it
    await showsText(reader, 'My own words.');
    await reader.sees('Saved on this device');
    await reader.sees('Mark done');
    await page.run((doc) => window.parts('share/sharedDocs').checkShare(doc), id);
    await page.click('Load their version');
    await showsText(page, 'Quickly:');

    // Logging out a moment after typing: the words are sent first, or DocuMend asks.
    await reader.go('/documents');
    await reader.go(`/editor?shared=${share}`);
    await shown(reader);
    const typeAndLogOut = async (words) => {
      await reader.click('.ProseMirror p');
      await reader.type(words);
      await reader.click('Log out');
      await reader.click('.dash-btn-dark');
    };
    await reader.run(() => { window.connected = window.fetch; window.fetch = async () => { throw new TypeError('Failed to fetch'); }; });
    await typeAndLogOut('No connection. ');
    await reader.sees('Log out without saving?');
    await reader.click('Cancel');
    assert.match(await textOf(reader), /No connection\./);
    await reader.run(() => { window.fetch = window.connected; });
    await saved(reader);
    await typeAndLogOut('Last words. ');
    await reader.at('/');
    await page.run((doc) => window.parts('share/sharedDocs').checkShare(doc), id);
    await page.click('Load their version');
    await showsText(page, 'Last words.');
    await showsText(page, 'No connection.');
    assert.deepEqual([page.errors, reader.errors], [[], []]);
  });

  member('when two people write at the same time, the second one chooses; allowed only to view, they get the reading page', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'EDIT');
    await openShared(reader, '/editor');
    await page.run((doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>The owner was first.</p>' }), id);
    await page.waitFor(async (doc) => (await window.parts('storage/db').db.shares.get(doc)).revision >= 2, id);
    await reader.click('.ProseMirror');
    await reader.type('My words. ');
    await reader.sees('changed this document while you were writing');
    await reader.click('Keep mine');
    await reader.waitFor(() => !document.querySelector('.editor-empty-note'));
    assert.match(await textOf(reader), /My words\./);
    await saved(reader);
    await page.run((doc) => window.parts('share/sharedDocs').checkShare(doc), id);
    await page.edit(id);
    await page.click('Load their version').catch(() => {}); // a closed document takes the change by itself
    await showsText(page, 'My words.');

    // Typing while the owner's newer text is on its way loses nothing.
    await page.waitFor(() => /^Saved on/.test(document.querySelector('.editor-save-line').innerText.trim()));
    const { revision } = await page.run((doc) => window.parts('storage/db').db.shares.get(doc), id);
    await page.click('.ProseMirror p');
    await page.type('The owner again. ');
    await page.waitFor(async (doc, known) => (await window.parts('storage/db').db.shares.get(doc)).revision > known, id, revision);
    await slow(reader, 'GET', '/shares/[^/]+$', 1500);
    const looks = () => performance.getEntriesByType('resource').filter(({ name }) => name.endsWith('/status')).length;
    const before = await reader.run(looks);
    await look(reader);
    await reader.waitFor((count) => performance.getEntriesByType('resource').filter(({ name }) => name.endsWith('/status')).length > count, before);
    await reader.click('.ProseMirror p');
    await reader.type('Typed meanwhile. ');
    await reader.sees('changed this document while you were writing');
    assert.match(await textOf(reader), /Typed meanwhile\./);
    await reader.click('Load theirs');
    await showsText(reader, 'The owner again.');

    // The same account in another tab.
    await reader.run(async () => {
      const { openShared: open, saveShared } = window.parts('share/sharedDocs');
      await saveShared(await open(new URLSearchParams(location.search).get('shared')), '<p>From the other tab.</p>');
    });
    await reader.click('.ProseMirror p');
    await reader.type('From this tab. ');
    await reader.sees('You, in another tab or on another device, changed this document');
    await reader.click('Load the other');
    await showsText(reader, 'From the other tab.');

    // Locked while something is on its way: the text goes, and the password is asked for only on a click.
    await slow(reader, 'GET', '/comments$', 1000);
    await reader.reload();
    await shown(reader);
    await reader.run(() => window.parts('storage/vaultSession').clearVaultKey());
    await reader.sees('Your documents are locked');
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    assert.deepEqual(await reader.run(() => [document.querySelector('.ProseMirror').innerText.trim(), Boolean(document.querySelector('.unlock-shell'))]), ['', false]);
    await reader.click('.editor-empty-note button');
    await reader.fill('#unlock-secret', SECRET);
    await reader.press('Enter');
    await shown(reader);
    await showsText(reader, 'From the other tab.');

    // Told to view only while words are on their way: they are not sent, and the buttons say why.
    const allow = (permission) => page.run(async (doc, may) => {
      const shares = window.parts('share/sharedDocs');
      await shares.setPermission(doc, (await shares.getShare(doc)).people[0].id, may);
    }, id, permission);
    await allow('VIEW');
    await reader.click('.ProseMirror p');
    await reader.type('Too late. ');
    await reader.sees('You can now only read this document');
    await reader.click('Bold (Ctrl+B)');
    await reader.sees('You can only read this document.');
    await allow('EDIT');
    await reader.reload();
    await shown(reader);

    // Allowed to view only from now on, and then not at all.
    const access = (work) => page.run(async (doc, name) => {
      const shares = window.parts('share/sharedDocs');
      const [{ id: person }] = (await shares.getShare(doc)).people;
      await (name === 'view' ? shares.setPermission(doc, person, 'VIEW') : shares.removePerson(doc, person));
    }, id, work);
    await access('view');
    await look(reader);
    await reader.at('/shared');
    await reader.sees('Can view');
    await showsText(reader, 'From the other tab.');
    await access('none');
    await look(reader);
    await reader.sees('not shared with you any more');
  });

  /** Shares a document that is already on the Share page with one more person. */
  async function shareWithAnother(page, id, someone, permission = 'VIEW') {
    await page.run(async (doc, email, may) => {
      const { findPerson, shareWith } = window.parts('share/sharedDocs');
      await shareWith(doc, await findPerson(email), may);
    }, id, someone.account.email, permission);
  }
  /** Selects words and comments on them. */
  async function comment(who, words, text, button) {
    await who.select(words);
    await who.click(button);
    await who.waitFor((quote) => document.querySelector('.comment-quote')?.innerText === quote, words);
    await who.type(text);
    await who.click('.comment-send');
    await who.waitFor((said) => !document.querySelector('.comment-form') && document.querySelector('.comment-list')?.innerText.includes(said), text);
  }
  const marked = (page) => page.run(() => [...document.querySelectorAll('.comment-mark')].map((mark) => mark.innerText));
  /** The stored comments of one document; the other tests have theirs in the same database. */
  const storedComments = (id) => {
    const { rowsOf } = app.api.database;
    const share = rowsOf('SharedDocument').find(({ docId }) => docId === id);
    return rowsOf('SharedComment').filter(({ shareId }) => shareId === share.id);
  };
  const news = (page, id) => page.run((doc) => window.parts('share/sharedDocs').checkShare(doc), id);

  member('someone who may only view comments on a passage; the owner answers and resolves, and the server reads none of it', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'VIEW');
    await openShared(reader);
    await reader.sees('No comments yet');
    await comment(reader, 'your eyes', 'Whose eyes are meant?', '.shared-comment');
    await reader.waitFor(() => document.querySelector('.comment-mark'));
    assert.deepEqual(await marked(reader), ['your eyes']);

    await page.edit(id);
    await news(page, id);
    await page.sees('1 comment');
    assert.deepEqual(await marked(page), ['your eyes']);
    await page.click('.comment-mark');
    await page.waitFor(() => document.querySelector('.comment-card.is-current')?.innerText.includes('Whose eyes are meant?'));
    await page.sees('Reading Person');
    await page.click('Reply');
    await page.type('The reader’s.');
    await page.click('.comment-send');
    await page.waitFor(() => document.querySelector('.comment-replies')?.innerText.includes('The reader’s.'));

    await look(reader);
    await reader.waitFor(() => document.querySelector('.comment-replies')?.innerText.includes('The reader’s.'));
    assert.equal(await reader.run(() => document.querySelectorAll('.comment-replies button').length), 0, 'the owner’s answer is not theirs to delete');
    assert.ok(!onServer().includes('Whose eyes') && !onServer().includes('your eyes') && !onServer().includes('The reader’s'));
    assert.ok(!(await inBrowser(reader)).includes('Whose eyes'), 'nor is it kept in the reader’s browser');
    assert.equal(await page.run(async (doc) => (await window.parts('storage/documents').getDocument(doc)).content, id), '<p>For your eyes.</p>', 'the text itself is not marked');

    await page.click('Resolve');
    await page.sees('No open comments');
    await page.waitFor(() => !document.querySelector('.comment-mark'));
    await look(reader);
    await reader.click('Show resolved (1)');
    await reader.click('Reopen');
    await reader.waitFor(() => document.querySelector('.comment-mark'));
    await reader.click('Delete');
    await reader.asked(/The comment and its replies/);
    await reader.sees('No comments yet');
    assert.deepEqual(storedComments(id), []);
    assert.deepEqual([page.errors, reader.errors], [[], []]);
  });

  member('a comment follows its words while the owner writes, and stays in the list when they are gone', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'VIEW');
    await openShared(reader);
    await comment(reader, 'eyes', 'Or ears?', '.shared-comment');
    await page.edit(id);
    await news(page, id);
    await page.waitFor(() => document.querySelector('.comment-mark'));
    await page.click('.ProseMirror p');
    await page.press('Home');
    await page.type('This page is meant only for one person. ');
    assert.deepEqual(await marked(page), ['eyes']);
    await page.waitFor(async (doc) => (await window.parts('storage/db').db.shares.get(doc)).revision >= 2, id);
    await look(reader);
    await showsText(reader, 'only for one person');
    await reader.waitFor(() => document.querySelector('.comment-mark')?.innerText === 'eyes');

    await page.press('Control+a');
    await page.type('Something else.');
    await page.click('1 comment');
    await page.sees('This text has changed.');
    await page.sees('Or ears?');
    assert.deepEqual(await marked(page), []);
  });

  member('after somebody is removed the comments open with the new key, and the last person leaving does not delete them', async (page, open) => {
    const { reader, id } = await sharing(page, open, 'VIEW');
    const other = await open('member', 'Second Reader');
    await protect(other);
    await other.run(() => window.parts('share/sharedDocs').setReceiving(true));
    await shareWithAnother(page, id, other);
    await openShared(reader);
    await openShared(other);
    await comment(other, 'your eyes', 'Mine too?', '.shared-comment');
    await look(reader);
    await reader.sees('Mine too?');

    await page.waitFor(() => document.querySelectorAll('.people-remove').length === 2);
    const nth = await page.run((email) => [...document.querySelectorAll('.people-list li')].findIndex((row) => row.innerText.includes(email)), other.account.email);
    await page.click('.people-remove', { nth });
    await page.asked(/Stop sharing/);
    await page.waitFor(async (doc) => { const row = await window.parts('storage/db').db.shares.get(doc); return row.keyVersion === 2 && !row.rekeyNeeded; }, id);
    await look(other);
    await other.sees('not shared with you any more');
    assert.ok(!(await other.run(() => document.body.innerText)).includes('Mine too?'));

    await comment(reader, 'For', 'Written before this page heard of the new key.', '.shared-comment'); // no look() first
    await reader.sees('Mine too?');
    assert.deepEqual(storedComments(id).map(({ keyVersion }) => keyVersion), [2, 2]);

    await page.click('.people-remove');
    await page.asked(/Stop sharing/);
    await page.sees('2 comments are kept');
    await page.edit(id);
    await page.click('2 comments');
    await page.sees('Mine too?');
    await page.sees('Written before this page heard');

    await page.go(`/share?doc=${id}`);
    await page.click('Delete comments');
    await page.asked(/All comments on “Shared chapter”/);
    await page.loses('comments are kept');
    assert.equal(app.api.database.rowsOf('SharedDocument').filter(({ docId }) => docId === id).length, 0, 'nothing is left on the server');
  });

  /* ---- With a link, for someone who has no account ---- */

  /** Makes a link on the Share page, as its owner does. Gives its address, as Copy link does. */
  async function makeLink(page, name) {
    await page.fill('#link-name', name);
    await page.click('Create link');
    await page.sees(`The link for ${name} is ready.`);
    await page.run(() => { window.copied = []; navigator.clipboard.writeText = async (text) => { window.copied.push(text); }; });
    const rows = () => page.run(() => [...document.querySelectorAll('[aria-label="Links to this document"] li')].map((row) => row.innerText));
    await page.waitFor((who) => document.querySelector('[aria-label="Links to this document"]')?.innerText.includes(who), name);
    await page.click('[aria-label="Links to this document"] .share-copy-key-btn', { nth: (await rows()).findIndex((row) => row.includes(name)) });
    await page.waitFor(() => window.copied.length);
    return page.run(() => window.copied[0]);
  }
  const linking = async (page, name = 'Dr. Ahmed') => {
    await protect(page);
    const id = await page.seed('Linked chapter', '<p>For your eyes.</p>');
    await page.go(`/share?doc=${id}`);
    return { id, address: await makeLink(page, name) };
  };
  /** Opens a link in a browser that has never seen this site. */
  async function follow(open, address) {
    const guest = await open('person');
    await guest.open(address.slice(address.indexOf('/read')));
    await guest.waitFor(() => document.querySelector('.ProseMirror')?.innerText.trim() && !document.querySelector('.shared-body').hidden);
    return guest;
  }
  const setLink = (id, data) => {
    const { rowsOf, shareLink } = app.api.database;
    return shareLink.updateMany({ where: { shareId: rowsOf('SharedDocument').find(({ docId }) => docId === id).id }, data });
  };

  member('a link opens the document without an account; the reader comments by name, and the server reads none of it', async (page, open) => {
    const { id, address } = await linking(page);
    assert.match(address, /\/read#[0-9a-f]{32}$/);
    const guest = await follow(open, address);
    assert.equal(await textOf(guest), 'For your eyes.');
    await guest.sees('Linked chapter');
    await guest.sees('with Dr. Ahmed');
    await guest.sees('Available until');
    await guest.click('.ProseMirror');
    await guest.type('I should not be able to.');
    assert.equal(await textOf(guest), 'For your eyes.');
    await comment(guest, 'your eyes', 'Whose eyes are meant?', '.shared-comment');

    await page.edit(id);
    await news(page, id);
    await page.click('.comment-mark');
    await page.waitFor(() => /Dr\. Ahmed\s+Link/.test(document.querySelector('.comment-card.is-current')?.innerText));
    await page.click('Reply');
    await page.type('The reader’s.');
    await page.click('.comment-send');
    await page.waitFor(() => document.querySelector('.comment-replies')?.innerText.includes('The reader’s.'));
    await look(guest);
    await guest.waitFor(() => document.querySelector('.comment-replies')?.innerText.includes('Owner'));
    await guest.click('Resolve');
    await guest.sees('No open comments');

    const secret = address.split('#')[1];
    const private_ = ['For your eyes', 'your eyes', 'Linked chapter', 'Whose eyes', 'The reader’s', 'Dr. Ahmed', secret];
    for (const [where, everything] of Object.entries({
      'the server': JSON.stringify(['SharedDocument', 'SharedComment', 'ShareLink'].map(app.api.database.rowsOf)),
      'what the reader sent': JSON.stringify(guest.requests),
      'the reader’s browser': await inBrowser(guest),
    })) {
      for (const words of private_) assert.ok(!everything.includes(words), `${where} holds “${words}”`);
    }
    for (const [where, everything] of Object.entries({ 'the server': onServer(), 'what the owner sent': JSON.stringify(page.requests), 'the owner’s browser': await inBrowser(page) })) {
      assert.ok(!everything.includes(secret), `${where} holds the secret`);
    }
    assert.deepEqual([page.errors, guest.errors], [[], []]);
  });

  member('from a phone: the text fits, and a comment in Urdu reads from the right', async (page, open) => {
    const { address } = await linking(page);
    const guest = await open('person');
    await guest.resize(375, 780);
    await guest.open(address.slice(address.indexOf('/read')));
    await showsText(guest, 'For your eyes.');
    const fits = () => guest.run(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(await fits() <= 1, 'the text');
    await guest.select('your eyes');
    await guest.click('.shared-comment');
    await guest.waitFor(() => {
      const box = document.querySelector('.comment-form textarea')?.getBoundingClientRect();
      return box && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    });
    const urdu = 'یہ جملہ دوبارہ لکھیں۔';
    await guest.type(urdu);
    await guest.click('.comment-send');
    const right = (who) => who.waitFor((text) => {
      const node = [...document.querySelectorAll('.comment-text')].find(({ innerText }) => innerText === text);
      return node && getComputedStyle(node).direction === 'rtl';
    }, urdu);
    await right(guest);
    assert.ok(await fits() <= 1, 'the comment');
    await page.go('/documents');
    await page.click('Linked chapter');
    await page.click('1 comment');
    await right(page);
  });

  member('a document with comments is exported without them', async (page, open) => {
    const { id, address } = await linking(page);
    const guest = await follow(open, address);
    await comment(guest, 'your eyes', 'Whose eyes are meant?', '.shared-comment');
    await page.edit(id);
    await page.click('Comments');
    await page.waitFor(() => document.querySelector('.comment-mark'));
    await page.run(() => {
      window.printed = [];
      new MutationObserver((changes) => changes.flatMap(({ addedNodes }) => [...addedNodes]).filter(({ tagName }) => tagName === 'IFRAME').forEach((frame) => {
        frame.contentWindow.print = () => window.printed.push(frame.contentDocument.documentElement.outerHTML);
      })).observe(document.body, { childList: true });
    });
    await page.click('[title="Download as a Word file"]');
    const { default: mammoth } = await import('mammoth');
    const { value } = await mammoth.convertToHtml({ buffer: await page.download('Linked chapter.docx') });
    assert.match(value, /For your eyes\./);
    assert.doesNotMatch(value, /Whose eyes|comment/i);
    await page.click('.editor-file-tab');
    await page.waitFor(() => document.querySelector('.editor-file-menu'));
    await page.click('.editor-file-menu [aria-haspopup="menu"]');
    await page.click('PDF');
    await page.waitFor(() => window.printed.length === 1);
    const printed = await page.run(() => window.printed[0]);
    assert.match(printed, /For your eyes\./);
    assert.doesNotMatch(printed.slice(printed.indexOf('<body>')), /Whose eyes|comment-mark/);
  });

  member('a deleted link closes at once; another one goes on with the new key, the comments and the changes', async (page, open) => {
    const { id, address } = await linking(page, 'First Reader');
    const second = await makeLink(page, 'Second Reader');
    const [ends, stays] = await Promise.all([follow(open, address), follow(open, second)]);
    await comment(ends, 'eyes', 'Or ears?', '.shared-comment');

    await page.click('[aria-label="Delete the link for First Reader"]');
    await page.asked(/The link for First Reader/);
    await page.waitFor(async (doc) => { const row = await window.parts('storage/db').db.shares.get(doc); return row.keyVersion === 2 && !row.rekeyNeeded; }, id);
    await look(ends);
    await ends.sees('This link does not work any more.');
    assert.equal(await textOf(ends), '');
    assert.ok(!(await ends.run(() => document.body.innerText)).includes('Or ears?'));

    await comment(stays, 'your', 'Written before this page heard of the new key.', '.shared-comment'); // no look() first
    await stays.waitFor(() => /First Reader\s+Link/.test(document.querySelector('.comment-list')?.innerText));
    await page.run((doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>A newer text for your eyes.</p>' }), id);
    await page.waitFor(async (doc) => (await window.parts('storage/db').db.shares.get(doc)).revision >= 2, id);
    await look(stays);
    await showsText(stays, 'A newer text');
    await stays.waitFor(() => document.querySelectorAll('.comment-mark').length === 2);
    await stays.open(second.slice(second.indexOf('/read')));
    await showsText(stays, 'A newer text');
  });

  member('a link that is over, cut off or without a connection says so', async (page, open) => {
    const { id, address } = await linking(page);
    const guest = await follow(open, address);
    await guest.run(() => { location.hash = location.hash.slice(0, 20); });
    await guest.sees('This link is not complete.');
    await guest.run((hash) => { location.hash = hash; }, address.split('#')[1]);
    await guest.waitFor(() => !document.querySelector('.shared-body').hidden);
    assert.equal(await textOf(guest), 'For your eyes.');

    await guest.offline(true);
    await look(guest);
    assert.equal(await textOf(guest), 'For your eyes.', 'a lost connection takes nothing away');
    await guest.offline(false);
    await setLink(id, { expiresAt: new Date(Date.now() - 1000) });
    await look(guest);
    await guest.sees('This link does not work any more.');
    assert.equal(await textOf(guest), '');

    await news(page, id);
    await page.sees('Expired on');
    await page.loses('Copy link');
  });

  member('a document with only a link: the Privacy tab counts it, and deleting it leaves nothing on the server', async (page) => {
    const { id } = await linking(page);
    // As a browser has it that was last here before there were links.
    await page.run((doc) => window.parts('storage/db').db.shares.update(doc, { links: undefined }), id);
    await page.edit(id);
    await page.click('Privacy');
    await page.sees('Personal details in the text');
    await news(page, id);
    await page.sees('Shared with 1 link');
    assert.deepEqual(page.errors, []);
    await page.go(`/share?doc=${id}`);
    await page.click('[aria-label="Delete the link for Dr. Ahmed"]');
    await page.asked(/The link for Dr\. Ahmed/);
    await page.loses('Works until');
    await page.waitFor(async (doc) => !(await window.parts('storage/db').db.shares.get(doc)), id);
    assert.equal(app.api.database.rowsOf('SharedDocument').filter(({ docId }) => docId === id).length, 0);
  });

  member('the comments tab of a document that is not shared leads to the Share page', async (page) => {
    const id = await page.seed('Chapter one', '<p>Words.</p>');
    await page.edit(id);
    await page.click('Comments');
    await page.click('.editor-comments-go button');
    await page.at('/share');
  });

  member('the other person can take a shared document off their own list', async (page, open) => {
    const { reader } = await sharing(page, open, 'VIEW');
    await openShared(reader);
    await reader.click('Remove from my list');
    await reader.asked(/Remove from your list/);
    await reader.at('/documents');
    await reader.waitFor(() => !document.querySelector('.shared-row'));
  });

  member('sharing says what is in the way: no sync password, your own address, someone who did not agree', async (page, open) => {
    const id = await page.seed('Chapter one', '<p>Words.</p>');
    await page.go(`/share?doc=${id}`);
    await page.sees('Sharing needs a sync password');
    await protect(page);
    const find = async (email) => {
      await page.fill('#people-email', email);
      await page.click('.people-form button[type=submit]');
    };
    const other = await open('member', 'Quiet Person');
    await page.waitFor(() => document.querySelector('#people-email'));
    await find('not an address');
    await page.sees('That email address does not look right.');
    await find(other.account.email);
    await page.waitFor(() => { const said = document.querySelector('.people-message')?.innerText; return said && !said.includes('look right'); });
    const refusal = await page.run(() => document.querySelector('.people-message').innerText);
    await find('nobody@example.test');
    await page.waitFor(() => document.querySelector('.people-message')?.innerText.trim());
    assert.equal(await page.run(() => document.querySelector('.people-message').innerText), refusal, 'it never tells who has an account');
    await find(page.account.email);
    await page.waitFor((before) => ![before, undefined, ''].includes(document.querySelector('.people-message')?.innerText), refusal);
  });
});

describe('sending a document directly', { concurrency: 4 }, () => {
  member('with a room code, from one browser to the other, and the server sees none of it', async (page, open) => {
    const friend = await open('member', 'Second Person');
    await page.seed('Sent chapter', '<p>Straight to you.</p>');
    await friend.seed('Something of theirs');
    await page.go('/share');
    await page.click('Create a code');
    await page.waitFor(() => /^[A-Z0-9]{6}$/.test([...document.querySelectorAll('.share-key-code')].at(-1)?.innerText ?? ''));
    const code = await page.run(() => [...document.querySelectorAll('.share-key-code')].at(-1).innerText);
    await friend.go('/share');
    await friend.fill('#join-code-input', code);
    await friend.click('Join');
    await page.sees('Ready to send');
    await page.click('Send this document');
    await friend.sees('Received “Sent chapter”');
    await friend.click('Save as new document');
    await friend.at('/editor');
    await showsText(friend, 'Straight to you.');
    assert.ok(!onServer().includes('Straight to you'));
  });

  member('the link to a code can be copied', async (page) => {
    await page.seed('Something of mine');
    await page.go('/share');
    await page.click('Create a code');
    await page.waitFor(() => /^[A-Z0-9]{6}$/.test([...document.querySelectorAll('.share-key-code')].at(-1)?.innerText ?? ''));
    const code = await page.run(() => [...document.querySelectorAll('.share-key-code')].at(-1).innerText);
    await page.run(() => { window.copied = []; navigator.clipboard.writeText = async (text) => { window.copied.push(text); }; });
    await page.click('Copy link');
    await page.sees('Link copied');
    assert.match(await page.run(() => window.copied[0]), new RegExp(`/share\\?room=${code}$`));
  });

  member('opened from its link, the Share page holds the code and asks before joining', async (page, open) => {
    const friend = await open('member', 'Second Person');
    await page.seed('Sent chapter', '<p>Straight to you.</p>');
    await page.go('/share');
    await page.click('Create a code');
    await page.waitFor(() => document.querySelector('[alt="QR code of the share link"]')?.naturalWidth > 100);
    const code = await page.run(() => [...document.querySelectorAll('.share-key-code')].at(-1).innerText);
    await friend.open(`/share?room=${code.toLowerCase()}`);
    await friend.sees(`Join with code ${code}?`);
    await page.sees('Waiting');
    await friend.click('.share-connected-callout .share-copy-key-btn');
    await page.sees('Ready to send');
    // This friend has no document of their own yet: the one that arrives is the first.
    await page.click('Send this document');
    await friend.sees('Received “Sent chapter”');
    await friend.click('Save as new document');
    await friend.at('/editor');
    await showsText(friend, 'Straight to you.');
  });

  member('somebody without a document can be sent a locked file, and code in it is taken out', async (page, open) => {
    const friend = await open('member', 'Second Person');
    const id = await page.seed('Nasty', '<p>Harmless words.</p>');
    await page.run(async (doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>Harmless words.</p><img src="https://tracker.example.test/seen.png" onerror="window.hacked = 1"><script>window.hacked = 1</script><p><a href="javascript:window.hacked=1">press</a></p>' }), id);
    await friend.go('/share');
    await friend.waitFor(() => document.querySelector('.share-key-code')?.innerText.startsWith('MIIB'));
    const key = await friend.run(() => document.querySelector('.share-key-code').innerText);
    const pkg = await page.run(async (doc, theirs) => {
      const { content } = await window.parts('storage/documents').getDocument(doc);
      return JSON.stringify({ documendPackage: 1, title: 'Nasty', ...await window.parts('storage/shareCrypto').encryptForRecipient(content, await window.parts('storage/shareKeys').importPublicKeyBase64(theirs)) });
    }, id, key);
    await friend.seed('Made in between'); // the file is still opened, though a document is chosen now
    await friend.attach('#import-file-input', await app.makeFile('nasty.documend_secure_package', pkg));
    await friend.click('Open file');
    await friend.click('Save as new document');
    await friend.at('/editor');
    await showsText(friend, 'Harmless words.');
    const content = await friend.run(async () => {
      const { getDocument, listDocuments } = window.parts('storage/documents');
      return (await getDocument((await listDocuments()).find(({ title }) => title === 'Nasty').id)).content;
    });
    assert.doesNotMatch(content, /script|onerror|tracker|javascript/);
    assert.ok(!friend.requests.some(({ url }) => url.includes('tracker.example.test')));
  });

  member('offline, Create a code says it cannot reach the server and shows no code', async (page) => {
    await page.seed('Something of mine');
    await page.go('/share');
    await page.offline(true);
    await page.click('Create a code');
    await page.sees('Could not reach the sync server');
    assert.ok(!await page.run(() => /^[A-Z0-9]{6}$/.test([...document.querySelectorAll('.share-key-code')].at(-1)?.innerText ?? '')));
    assert.ok(!await page.run(() => document.body.innerText.includes('Share the code or the link')));
  });

  member('with a code nobody is sharing, says so and gives the code back to correct', async (page) => {
    await page.seed('Something of mine');
    await page.go('/share');
    await page.fill('#join-code-input', 'zzzzzz');
    await page.click('Join');
    await page.sees('No one is sharing with that code');
    await page.waitFor(() => document.querySelector('#join-code-input')?.value === 'ZZZZZZ');
    assert.ok(!await page.run(() => document.body.innerText.includes('Waiting for the other person')));
  });

  member('in a locked file, which only the person it is for can open', async (page, open) => {
    const friend = await open('member', 'Second Person');
    await page.seed('Sent chapter', '<p>For one person only.</p>');
    await friend.seed('Their document');
    await friend.go('/share');
    const keyOf = (who) => who.waitFor(() => document.querySelector('.share-key-code')?.innerText.startsWith('MIIB')).then(() => who.run(() => document.querySelector('.share-key-code').innerText));
    const key = await keyOf(friend);
    await page.go('/share');
    await keyOf(page);
    await page.fill('#package-name-input', 'for-you');
    await page.fill('#recipient-key-input', key);
    await page.click('Export file');
    const bytes = await page.download('for-you.documend_secure_package');
    assert.ok(!bytes.includes('For one person only'));
    const file = await app.makeFile('for-you.documend_secure_package', bytes);
    for (const [who, words] of [[page, 'could not be opened'], [friend, 'Opened “Sent chapter”']]) {
      await who.attach('#import-file-input', file);
      await who.click('Open file');
      await who.sees(words);
    }
    await friend.click('Save as new document');
    await friend.at('/editor');
    await showsText(friend, 'For one person only.');
  });
});

describe('without a connection', { concurrency: 4 }, () => {
  member('with the server down, writing and saving go on, and the list follows when it is back', async (page) => {
    const id = await page.seed('Chapter one', '<p>Before.</p>');
    await page.cutOff(true);
    await page.reload();
    await page.edit(id);
    await page.click('.ProseMirror');
    await page.type('Written meanwhile. ');
    await page.sees('Saved on this device');
    await page.run((doc) => window.parts('storage/documents').renameDocument(doc, 'Renamed meanwhile'), id);
    assert.ok(!onServer().includes('Renamed meanwhile'));
    await page.cutOff(false);
    await page.run(() => { window.dispatchEvent(new Event('online')); });
    await page.waitFor(async () => (await window.parts('storage/db').db.syncQueue.count()) === 0);
    assert.ok(onServer().includes('Renamed meanwhile'));
  });

  visitor('signing in without a connection says why it does not work', async (page) => {
    await page.open('/login');
    await page.cutOff(true);
    await page.fill('#login-email', 'someone@example.test');
    await page.fill('#login-password', 'a made-up password');
    await page.click('.login-submit');
    await page.sees('could not reach the server');
  });

  visitor('once visited, the app opens with no connection at all, and the checks still run', async (_, open) => {
    const page = await open('person', { installed: true });
    await page.open('/signup');
    for (const [field, value] of Object.entries({ 'first-name': 'Train', 'last-name': 'Writer', email: 'train@example.test', password: 'a made-up password' })) await page.fill(`#${field}`, value);
    await page.click('.signup-submit');
    await page.at('/dashboard');
    const id = await page.seed('On the train', '<p>The sample has 40 students. Everyone answered. The sample has 50 students.</p>');
    await page.waitFor(async () => (await navigator.serviceWorker.getRegistration())?.active && navigator.serviceWorker.controller !== undefined);
    await page.offline(true);
    await page.reload();
    await page.sees('You are offline');
    await page.edit(id);
    await page.sees('Numbers do not match');
  });
});

describe('text from outside', { concurrency: 4 }, () => {
  visitor('the clean-up removes anything that could run, and leaves honest text the same to the letter', async (page) => {
    await page.open('/login');
    const clean = (html) => page.run((dirty) => window.parts('storage/html').sanitizeHtml(dirty), html);
    const attacks = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="java\nscript:alert(1)">x</a>', '<a href=" javascript:alert(1)">x</a>',
      '<a href="data:text/html,<script>alert(1)</script>">x</a>', '<svg onload=alert(1)></svg>', '<iframe src="https://evil.example.test"></iframe>',
      '<p style="background:url(https://evil.example.test)">x</p>', '<p onmouseover="alert(1)">x</p>', '<img src="https://evil.example.test/seen.png">',
      '<form action="https://evil.example.test"><button>x</button></form>', '<math><mtext><script>alert(1)</script></mtext></math>'];
    for (const attack of attacks) assert.ok(!/script|on\w+=|evil\.example|data:text|<form|<svg|<iframe/i.test(await clean(attack)), `${attack} → ${await clean(attack)}`);
    const honest = '<h1>Title</h1><p style="text-align: center;">A <strong>bold</strong> <em>word</em> &amp; a <a target="_blank" rel="noopener noreferrer nofollow" href="https://example.test/">link</a></p>'
      + '<ul><li><p>one</p></li></ul><table><tbody><tr><td colspan="1" rowspan="1"><p>cell</p></td></tr></tbody></table><blockquote><p>said</p></blockquote>';
    assert.equal(await clean(honest), honest);
  });

  /** A second account signs in to this browser. Gives the titles in its list on the server. */
  async function secondAccount(page, open) {
    const { account } = await open('member', 'Second Account');
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.click('.dash-modal-actions button', { nth: 1 });
    await page.waitFor(() => !document.querySelector('.dash-shell'));
    await page.cutOff(false);
    await app.signIn(page, account);
    await page.run(() => window.parts('sync/metadata').remoteListAsked());
    await listed(page);
    const { id } = app.api.database.rowsOf('User').find(({ email }) => email === account.email);
    return app.api.database.rowsOf('DocumentMeta').filter(({ userId }) => userId === id).map(({ title }) => title);
  }
  member('a second account in the same browser does not get the first one’s documents in its list', async (page, open) => {
    await page.seed('A title of the first account', '<p>Words.</p>');
    await listed(page);
    assert.deepEqual(await secondAccount(page, open), []);
  });

  member('nor those the first one made without a connection, which reach the first one when it is back', async (page, open) => {
    const first = page.account; // signIn() below changes it
    await page.cutOff(true);
    await page.seed('Made offline by the first account', '<p>Words.</p>');
    assert.deepEqual(await secondAccount(page, open), []);
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.click('.dash-modal-actions button', { nth: 1 });
    await page.waitFor(() => !document.querySelector('.dash-shell'));
    await app.signIn(page, first);
    const { id } = app.api.database.rowsOf('User').find(({ email }) => email === first.email);
    const titles = () => app.api.database.rowsOf('DocumentMeta').filter(({ userId }) => userId === id).map(({ title }) => title);
    for (let tries = 0; tries < 60 && !titles().length; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 250); });
    assert.deepEqual(titles(), ['Made offline by the first account']);
  });
});

describe('two accounts in one browser', { concurrency: 4 }, () => {
  /** Signs out and signs in as `account`, without leaving the browser. Waits until its list has been compared. */
  async function change(page, account) {
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.click('.dash-modal-actions button', { nth: 1 });
    await page.waitFor(() => !document.querySelector('.dash-shell'));
    await app.signIn(page, account);
    await page.run(() => window.parts('sync/metadata').remoteListAsked());
    await listed(page);
  }
  const second = async (open) => (await open('member', 'Second Account')).account;
  const titles = (page) => page.run(async () => (await window.parts('storage/documents').listDocuments()).map(({ title }) => title));
  const read = (page, id) => page.run(async (doc) => (await window.parts('storage/documents').getDocument(doc))?.content ?? null, id);
  /** The record as it stands in the database, whoever it belongs to. */
  const record = (page, id) => page.run((doc) => window.parts('storage/db').db.documents.get(doc), id);

  member('each account sees only its own documents, folders, versions and imports', async (page, open) => {
    const first = page.account;
    const folder = await page.run(async () => (await window.parts('storage/folders').createFolder({ name: 'Zebra folder' })).id);
    const id = await page.seed('Zebra thesis', '<p>The zebra sentence.</p>', { folderId: folder });
    await page.run((doc) => window.parts('storage/versions').createVersion(doc, { label: 'Zebra snapshot' }), id);
    await page.open('/upload');
    await page.attach('input[type="file"]', await app.makeFile('zebra-import.txt', 'Words from a file.'));
    await page.click('Import document');
    await page.sees('Imported 4 words');
    await listed(page);

    await change(page, await second(open));
    for (const address of ['/dashboard', '/documents', `/editor?doc=${id}`, '/edit', `/version?doc=${id}`, `/share?doc=${id}`, '/upload', '/create-document', '/storage']) {
      await page.open(address);
      await page.waitFor(() => document.querySelector('main, .editor-workspace'));
      await page.run(() => new Promise((resolve) => { setTimeout(resolve, 500); }));
      const seen = await page.run(() => document.documentElement.innerText + [...document.querySelectorAll('option, input, [title], [aria-label]')].map((node) => [node.text, node.value, node.title, node.ariaLabel].join()).join());
      assert.ok(!/zebra/i.test(seen), `${address} shows the first account's work: ${seen.match(/.{0,30}zebra.{0,30}/is)?.[0]}`);
    }
    assert.deepEqual(await page.run(async (doc) => [
      (await window.parts('plans/limits').documentAllowance()).used,
      (await window.parts('storage/quota').getStorageReport()).documentCount,
      (await window.parts('storage/versions').listVersions(doc)).length,
    ], id), [0, 0, 0], 'they do not count for the plan either');

    await change(page, first);
    assert.deepEqual((await titles(page)).sort(), ['Zebra thesis', 'zebra-import']);
    assert.match(await read(page, id), /The zebra sentence/);
    await page.open('/documents');
    await page.sees('Zebra folder');
    await page.open('/upload');
    await page.sees('zebra-import.txt');
  }, { timeout: 240000 }); // it opens a dozen pages

  member('the sync password of the second account leaves the text of the first one alone', async (page, open) => {
    const first = page.account;
    const id = await page.seed('Without a password', '<p>Still readable.</p>');
    await page.run((doc) => window.parts('storage/versions').createVersion(doc), id);
    await listed(page);
    await change(page, await second(open));
    const own = await page.seed('With a password', '<p>To be sealed.</p>');
    await protect(page);
    await page.waitFor(async (doc) => Boolean((await window.parts('storage/db').db.documents.get(doc)).sealed), own);
    await page.run(() => window.parts('storage/atRest').sealStoredText());
    assert.equal((await record(page, id)).content, '<p>Still readable.</p>');
    await change(page, first);
    assert.equal(await allText(page, id), '<p>Still readable.</p> <p>Still readable.</p>');
  });

  member('text the second account had sealed before this was fixed is given back', async (page, open) => {
    const first = page.account;
    const id = await page.seed('Taken by mistake', '<p>Give this back.</p>');
    await page.run((doc) => window.parts('storage/versions').createVersion(doc), id);
    await listed(page);
    await change(page, await second(open));
    await protect(page);
    await page.run(async (doc) => {
      const { db } = window.parts('storage/db');
      const { sealFields } = window.parts('storage/textSeal');
      const sealed = await sealFields(window.parts('storage/vaultSession').peekVaultKey(), '<p>Give this back.</p>');
      await db.documents.update(doc, sealed);
      await db.versions.where('docId').equals(doc).modify(sealed);
    }, id);
    await page.reload(); // the tab opens the vault again by itself
    await page.waitFor(async (doc) => {
      const { db } = window.parts('storage/db');
      return [await db.documents.get(doc), ...await db.versions.where('docId').equals(doc).toArray()].every(({ content, sealed }) => content && !sealed);
    }, id);
    await change(page, first);
    assert.equal(await allText(page, id), '<p>Give this back.</p> <p>Give this back.</p>');
  });

  member('erasing, and closing the account, leave the other account’s documents', async (page, open) => {
    const first = page.account;
    const folder = await page.run(async () => (await window.parts('storage/folders').createFolder({ name: 'Stays too' })).id);
    const id = await page.seed('Stays', '<p>Not yours to erase.</p>', { folderId: folder });
    await page.run((doc) => window.parts('storage/versions').createVersion(doc), id);
    await listed(page);
    await change(page, await second(open));
    const own = await page.seed('Goes', '<p>Words.</p>');
    await page.run((doc) => window.parts('storage/versions').createVersion(doc), own);
    await page.open('/storage');
    await page.run(() => { window.beforeErasing = true; });
    await page.click('Erase everything in this browser');
    await page.asked(/1 document and/);
    await page.waitFor(() => !window.beforeErasing && document.querySelector('.stor-btn-danger')); // the page loads itself again
    assert.deepEqual([await record(page, own) ?? null, (await record(page, id)).title], [null, 'Stays']);
    assert.equal(await page.run((doc) => window.parts('storage/db').db.versions.where('docId').equals(doc).count(), own), 0);

    await page.open('/settings');
    await page.click('Close account');
    await page.asked(/Close your account/, 'DELETE');
    await page.at('/');
    await app.signIn(page, first);
    assert.equal(await allText(page, id), '<p>Not yours to erase.</p> <p>Not yours to erase.</p>');
    await page.open('/documents');
    await page.sees('Stays too');
  });

  member('a document from before accounts were noted goes to the account that has it in its list', async (page, open) => {
    const first = page.account;
    const folder = await page.run(async () => (await window.parts('storage/folders').createFolder({ name: 'Old folder' })).id);
    const id = await page.seed('Old document', '<p>From November.</p>', { folderId: folder });
    await listed(page);
    /** As records looked before 21 Dec 2026. */
    const forget = () => page.run(async () => {
      const { db } = window.parts('storage/db');
      for (const table of [db.documents, db.folders]) await table.toCollection().modify((row) => { delete row.ownerId; });
    });
    await forget();
    await change(page, await second(open));
    await page.waitFor(async () => (await window.parts('storage/documents').listDocuments()).length === 0);
    await page.waitFor(async () => (await window.parts('storage/folders').listFolders()).length === 0);
    await change(page, first);
    await page.waitFor(async () => (await window.parts('storage/documents').listDocuments()).length === 1);
    await page.waitFor(async () => (await window.parts('storage/folders').listFolders()).length === 1);
    assert.match(await read(page, id), /From November/);
  });

  member('a document deleted without a connection is taken off its own account’s list, not lost with the next one', async (page, open) => {
    const first = page.account;
    const id = await page.seed('Deleted on the train', '<p>Words.</p>');
    await listed(page);
    const other = await second(open);
    await page.cutOff(true);
    await page.run((doc) => window.parts('storage/documents').deleteDocument(doc), id);
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.click('.dash-modal-actions button', { nth: 1 });
    await page.waitFor(() => !document.querySelector('.dash-shell'));
    await page.cutOff(false);
    await app.signIn(page, other);
    await page.run(() => window.parts('sync/metadata').remoteListAsked());
    await page.run(() => new Promise((resolve) => { setTimeout(resolve, 800); }));
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.click('.dash-modal-actions button', { nth: 1 });
    await page.waitFor(() => !document.querySelector('.dash-shell'));
    await app.signIn(page, first);
    const row = () => app.api.database.rowsOf('DocumentMeta').find((entry) => entry.id === id);
    for (let tries = 0; tries < 40 && !row().deletedAt; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 250); });
    assert.ok(row().deletedAt, 'the first account’s list still has it');
  });
});
