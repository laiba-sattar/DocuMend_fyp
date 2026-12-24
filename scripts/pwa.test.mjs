/**
 * DocuMend as an installed app: what the browser needs to install it, the
 * Install app button, every page and the daily work without a connection, a
 * new version arriving while somebody writes, and opening a file with it.
 * In a real browser with the real service worker (scripts/test-kit/browser.mjs).
 * Needs Chrome or Edge. Run with `npm run test:pwa`.
 */
import { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { startApp } from './test-kit/browser.mjs';

const app = await startApp('pwa');
after(() => app.close());

const member = app.test('member');
const visitor = app.test('person');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const manifest = async () => (await fetch(`${app.home}/manifest.webmanifest`)).json();
/** Everything the service worker keeps for later. */
const stored = (page) => page.run(async () => {
  const names = (await caches.keys()).filter((name) => /precache/.test(name));
  return (await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => new URL(url).pathname)))).flat();
});

let writers = 0;
/** Somebody signed in, in a browser that keeps the app for use without a connection. */
async function installed(open) {
  const page = await open('person', { installed: true });
  writers += 1;
  const email = `train${writers}@example.test`;
  await page.open('/signup');
  for (const [field, value] of Object.entries({ 'first-name': 'Train', 'last-name': 'Writer', email, password: 'a made-up password' })) await page.fill(`#${field}`, value);
  await page.click('.signup-submit');
  await page.at('/dashboard');
  await page.waitFor(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
  return page;
}
const offer = (page) => page.run(() => {
  window.asked = 0;
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = async () => { window.asked += 1; return { outcome: 'accepted' }; };
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

describe('installing', { concurrency: 4 }, () => {
  visitor('Chrome finds nothing that stands in the way of installing it', async (_, open) => {
    const page = await open('person', { installed: true });
    await page.open('/');
    await page.waitFor(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated');
    const { errors } = await page.command('Page.getAppManifest');
    assert.deepEqual(errors, []);
    const { installabilityErrors } = await page.command('Page.getInstallabilityErrors');
    // The tests run in private windows, where nothing can be installed.
    assert.deepEqual(installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== 'in-incognito'), []);
  });

  visitor('the name, the start page, the pictures and the menu of the icon are all there', async (page) => {
    const { id, name, short_name: short, start_url: start, display, scope, icons, screenshots, shortcuts } = await manifest();
    assert.deepEqual([id, name, short, start, display, scope], ['/dashboard', 'DocuMend', 'DocuMend', '/dashboard', 'standalone', '/']);
    assert.ok(icons.some(({ purpose }) => purpose === 'maskable'));
    for (const { src, sizes, type } of [...icons, ...screenshots, ...shortcuts.flatMap((shortcut) => shortcut.icons)]) {
      const answer = await fetch(app.home + src);
      assert.match(answer.headers.get('content-type'), new RegExp(type.replace('+', '\\+')), src);
      if (type !== 'image/png') continue;
      const bytes = Buffer.from(await answer.arrayBuffer());
      assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes, src);
    }
    for (const form of ['wide', 'narrow']) assert.ok(screenshots.some(({ form_factor: factor }) => factor === form), form);
    for (const { url } of shortcuts) {
      await page.open(url);
      await page.waitFor(() => document.title.includes('DocuMend') && document.title !== 'DocuMend');
      assert.doesNotMatch(await page.run(() => document.title), /not found/i, url);
    }
  });

  member('Install app is in the sidebar when the browser allows it, asks once, and goes when it is done', async (page) => {
    const shown = () => page.run(() => [...document.querySelectorAll('.dash-install-btn')].filter((node) => node.offsetWidth).length);
    assert.equal(await shown(), 0, 'not before the browser offers it');
    assert.equal(await offer(page), true, 'the browser shows no bar of its own');
    await page.waitFor(() => document.querySelector('.dash-install-btn'));
    await page.go('/documents');
    await page.waitFor(() => document.querySelector('.docs-card, .docs-empty, main'));
    await page.click('Install app');
    await page.waitFor(() => window.asked === 1 && !document.querySelector('.dash-install-btn'));
    await offer(page);
    await page.waitFor(() => document.querySelector('.dash-install-btn'));
    await page.run(() => { window.dispatchEvent(new Event('appinstalled')); });
    await page.waitFor(() => !document.querySelector('.dash-install-btn'));
  });

  member('on a phone it is in the menu', async (page) => {
    await page.resize(375, 780);
    await offer(page);
    await page.click('Open menu');
    await page.click('.dash-drawer .dash-install-btn');
    await page.waitFor(() => window.asked === 1);
  });

  member('an iPhone, where Safari asks nothing, says how to do it', async (page) => {
    await page.command('Emulation.setUserAgentOverride', { userAgent: IPHONE });
    await page.resize(375, 780);
    await page.reload();
    await page.click('Open menu');
    await page.click('Install app');
    await page.sees('Add to Home Screen');
    await page.resize(1440);
    await page.sees('Install app');
  });
});

describe('without a connection', { concurrency: 3 }, () => {
  visitor('everything the app is made of is kept, and nothing that only the install question needs', async (_, open) => {
    const page = await installed(open);
    const kept = await stored(page);
    const { files } = await page.run(async () => ({ files: performance.getEntriesByType('resource').map(({ name }) => new URL(name)).filter(({ origin, pathname }) => origin === location.origin && /\.(js|css|wasm)$/.test(pathname) && pathname !== '/sw.js').map(({ pathname }) => pathname) }));
    assert.deepEqual(files.filter((file) => !kept.includes(file)), []);
    for (const needed of ['/index.html', '/manifest.webmanifest', '/icons/icon-192.png']) assert.ok(kept.includes(needed), needed);
    assert.ok(kept.some((file) => file.endsWith('.wasm')), 'the writing engine');
    assert.ok(!kept.some((file) => file.startsWith('/screenshots/')));
  });

  visitor('every page opens, by its address and after a reload', async (_, open) => {
    const page = await installed(open);
    const id = await page.seed('On the train', '<p>The sample has 40 students.</p>');
    await page.offline(true);
    for (const address of ['/dashboard', '/documents', `/editor?doc=${id}`, `/version?doc=${id}`, '/create-document', '/create-folder', '/upload', '/settings', '/storage', '/share', '/features', '/pricing', '/help', '/']) {
      await page.open(address);
      await page.waitFor(() => !document.querySelector('.account-gate') && document.querySelector('#root')?.innerText.trim().length > 40);
      await page.sees('You are offline');
      assert.ok((await page.run(() => location.pathname)) === address.split('?')[0], address);
    }
    assert.deepEqual(page.errors.filter((error) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(error)), []);
  });

  visitor('a day’s work: make a document, write, check, export, import, and go back to an old version', async (_, open) => {
    const page = await installed(open);
    await page.offline(true);
    await page.reload();
    await page.sees('You are offline');
    await page.go('/create-document');
    await page.fill('#newdoc-name', 'Written on a train');
    await page.click('.newdoc-primary');
    await page.at('/editor');
    await page.waitFor(() => document.querySelector('.ProseMirror[contenteditable="true"]'));
    await page.click('.ProseMirror');
    await page.type('The sample has 40 students. Everyone answered. The sample has 50 students.');
    await page.waitFor(() => document.querySelectorAll('.editor-heatmap-mark').length === 2); // the two numbers that differ
    await page.waitFor(() => document.querySelector('.editor-save-line.is-saved'));
    const id = await page.run(() => new URLSearchParams(location.search).get('doc'));
    await page.click('[title="Download as a Word file"]');
    const file = await page.download('Written on a train.docx');

    await page.run(async (doc) => {
      await window.parts('storage/versions').createVersion(doc, { label: 'Before the change' });
      await window.parts('storage/documents').updateDocument(doc, { content: '<p>Something else.</p>' });
    }, id);
    await page.go(`/version?doc=${id}`);
    await page.sees('Before the change');

    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile('Back again.docx', file));
    await page.sees('ready to import');
    await page.click('Import document');
    await page.sees('The original file was not changed');

    await page.offline(false);
    await page.sees('Back online');
    // The list on the server catches up by itself.
    await page.waitFor(async () => (await window.parts('storage/db').db.syncQueue.count()) === 0);
    const titles = app.api.database.rowsOf('DocumentMeta').map(({ title }) => title);
    for (const title of ['Written on a train', 'Back again']) assert.ok(titles.includes(title), title);
  });

  member('a file opened with DocuMend is ready to import', async (page) => {
    await page.go('/documents');
    await page.run(() => {
      Object.defineProperty(window, 'launchQueue', {
        configurable: true,
        value: { setConsumer: (consumer) => { consumer({ files: [{ getFile: async () => new File(['# From the computer\n\nWords.'], 'From the computer.md') }] }); } },
      });
    });
    const { file_handlers: [{ action, accept }] } = await manifest();
    assert.deepEqual(Object.values(accept).flat(), ['.docx', '.txt', '.md']);
    await page.go(action);
    await page.sees('ready to import');
    await page.click('Import document');
    await page.sees('The original file was not changed');
    assert.ok((await page.run(async () => (await window.parts('storage/documents').listDocuments()).map(({ title }) => title))).includes('From the computer'));
  });
});

describe('a new version', () => {
  visitor('says so while somebody writes, waits for Reload, and loses not one letter', async (_, open) => {
    const page = await installed(open);
    const id = await page.seed('Long day', '<p>Start.</p>');
    await page.reload(); // now the page belongs to the service worker, as on every later visit
    await page.waitFor(() => navigator.serviceWorker.controller);
    await page.edit(id);
    const worker = `${app.outDir}/sw.js`;
    const before = await readFile(worker, 'utf8');
    try {
      await writeFile(worker, `${before}\n// the next version`);
      await page.run(async () => { window.sameSpeech = true; await (await navigator.serviceWorker.getRegistration()).update(); });
      await page.sees('A new version of DocuMend is ready.');
      await page.click('.ProseMirror');
      await page.type(' Written while the new version waited.');
      assert.equal(await page.run(() => window.sameSpeech), true, 'it does not reload by itself');
      await page.click('Reload');
      await page.waitFor(() => window.sameSpeech === undefined && document.querySelector('.ProseMirror')?.innerText.includes('Start.'));
      assert.match(await page.text(), /Written while the new version waited\./);
      assert.deepEqual(page.questions, [], 'and nobody is asked whether to leave');
      await page.waitFor(async () => !(await navigator.serviceWorker.getRegistration()).waiting);
    } finally {
      await writeFile(worker, before);
    }
  });
});
