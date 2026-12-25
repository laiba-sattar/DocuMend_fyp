/**
 * The app as a person uses it: pages, accounts, documents, the editor,
 * versions and settings, in a real browser (scripts/test-kit/browser.mjs).
 * Needs Chrome or Edge. Run with `npm run test:app`.
 */
import { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './test-kit/browser.mjs';

const app = await startApp('app');
after(() => app.close());

const member = app.test('member'); // signed in to a new account
const visitor = app.test('person'); // nobody

const stored = (page, id) => page.run(async (doc) => window.parts('storage/documents').getDocument(doc), id);
const howMany = (page) => page.run(async () => window.parts('storage/db').db.documents.count());
const openId = (page) => page.run(() => new URLSearchParams(location.search).get('doc'));
// What Word puts on the clipboard for a two-level bullet list and a numbered list.
const WORD_LIST = "<html xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:w=\"urn:schemas-microsoft-com:office:word\"><head><meta name=Generator content=\"Microsoft Word 15\"><style>p.MsoListParagraph{margin-left:.5in}</style></head><body lang=EN-US><!--StartFragment--><p class=MsoNormal><b>Shopping</b><o:p></o:p></p><p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><!--[endif]-->Apples<o:p></o:p></p><p class=MsoListParagraphCxSpMiddle style='margin-left:1.0in;mso-add-space:auto;text-indent:-.25in;mso-list:l0 level2 lfo1'><!--[if !supportLists]--><span style='font-family:\"Courier New\"'><span style='mso-list:Ignore'>o<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp; </span></span></span><!--[endif]-->Green ones<o:p></o:p></p><p class=MsoListParagraphCxSpLast style='text-indent:-.25in;mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><!--[endif]-->Pears<o:p></o:p></p><p class=MsoNormal>Then:<o:p></o:p></p><p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l1 level1 lfo2'><!--[if !supportLists]--><span><span style='mso-list:Ignore'>1.<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp; </span></span></span><!--[endif]-->Wash <i>them</i><o:p></o:p></p><p class=MsoListParagraphCxSpLast style='text-indent:-.25in;mso-list:l1 level1 lfo2'><!--[if !supportLists]--><span><span style='mso-list:Ignore'>2.<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp; </span></span></span><!--[endif]-->Eat<o:p></o:p></p><!--EndFragment--></body></html>";

const PUBLIC = {
  '/': 'DocuMend', '/signup': 'Create an account', '/login': 'Sign in', '/forgot-password': 'Reset your password',
  '/features': 'Features', '/pricing': 'Subscription', '/help': 'Help and guide',
};
const WORKSPACE = {
  '/dashboard': 'Dashboard', '/documents': 'My documents', '/editor': 'Editor', '/version': 'Version history', '/create-document': 'New document',
  '/create-folder': 'New folder', '/upload': 'Upload', '/settings': 'Settings', '/storage': 'Storage', '/share': 'Share document',
  '/edit': 'Choose a document', '/set-password': 'Your password',
};
/** Goes to a page and waits until it is the one on the screen. */
async function visit(page, address, name) {
  await page.go(address);
  await page.waitFor((title) => document.title.startsWith(title) && !document.querySelector('.account-gate') && document.querySelector('#root')?.innerText.trim(), name);
}
/** Waits for a dialog, presses Esc, and waits until no dialog is left. `which` names it if it stays. */
async function escCloses(page, which) {
  await page.waitFor((_which) => document.querySelector('[role$="dialog"]'), which);
  await page.press('Escape');
  await page.waitFor((_which) => !document.querySelector('[role$="dialog"]'), which);
}

describe('pages', { concurrency: 4 }, () => {
  visitor('the pages anyone may read open, each with its own name on the tab', async (page) => {
    await page.open('/');
    for (const [address, name] of Object.entries(PUBLIC)) await visit(page, address, name);
    assert.deepEqual(page.errors, []);
  });

  visitor('every workspace page sends someone without an account to the sign-in page', async (page) => {
    await page.open('/login');
    for (const address of [...Object.keys(WORKSPACE), '/shared?id=x']) {
      await page.go(address);
      await page.at('/login');
    }
  });

  member('every workspace page opens, with its own name and without an error', async (page) => {
    await page.seed('Chapter one', '<p>Some words to show.</p>');
    for (const [address, name] of Object.entries(WORKSPACE)) await visit(page, address, `${name} · DocuMend`);
    assert.deepEqual(page.errors, []);
  });

  member('an address that does not exist says so', async (page) => {
    await visit(page, '/no-such-page', 'Page not found · DocuMend');
  });

  member('no page is wider than a phone, a tablet or a laptop, in light and dark', async (page) => {
    await page.seed('A document with quite a long title, to see where it ends up on a small screen', '<h1>One</h1><p>Some words.</p>');
    const wide = [];
    for (const theme of ['dark', 'light']) {
      if (theme === 'light') await page.click('Dark mode');
      for (const width of [375, 768, 1440]) {
        await page.resize(width);
        for (const [address, name] of Object.entries({ ...WORKSPACE, '/features': 'Features', '/pricing': 'Subscription', '/help': 'Help and guide' })) {
          await visit(page, address, name);
          const over = await page.run(async () => {
            const tooWide = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
            for (let tries = 0; tries < 20 && tooWide() > 1; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 50); }); // it may still be sliding in
            return tooWide();
          });
          if (over > 1) wide.push(`${address}, ${width} wide, ${theme}: ${over}px too wide`);
        }
      }
      await page.go('/dashboard');
    }
    assert.deepEqual(wide, []);
  });

  member('every button and field has a name that a screen reader can say', async (page) => {
    await page.seed('Chapter one', '<p>Some words.</p>');
    const nameless = [];
    for (const [address, name] of Object.entries({ ...WORKSPACE, ...PUBLIC })) {
      await visit(page, address, name);
      nameless.push(...await page.run((where) => [...document.querySelectorAll('button, a, input:not([type=hidden]), select, textarea')]
        .filter((node) => node.getClientRects().length && !(node.innerText?.trim() || node.ariaLabel || node.title || node.placeholder || node.labels?.length
          || node.getAttribute('aria-labelledby') || node.querySelector('img[alt]:not([alt=""]), svg[aria-label]')))
        .map((node) => `${where}: ${node.outerHTML.slice(0, 120)}`), address));
    }
    assert.deepEqual(nameless, []);
  });

  member('the menu opens every page it names, also on a phone', async (page) => {
    const menu = { 'My documents': '/documents', 'Version history': '/version', Settings: '/settings', Storage: '/storage', 'Share Document': '/share', Dashboard: '/dashboard' };
    for (const [name, address] of Object.entries(menu)) {
      await page.click(name);
      await page.at(address);
    }
    await page.resize(375, 800);
    await page.click('Open menu');
    await page.click('My documents');
    await page.at('/documents');
  });

  member('Esc closes every dialog, and the focus goes back to where it was', async (page) => {
    const id = await page.seed('Dialogs', '<p>Water boils here.</p>');
    await page.run(async (doc) => {
      const { createVersion } = window.parts('storage/versions');
      await createVersion(doc, { label: 'First' });
      await createVersion(doc, { label: 'Second' });
    }, id);

    await page.go('/help');
    await page.click('.help-quick-card');
    await escCloses(page, 'a Help article');

    await page.go('/share');
    await page.click('Show QR code');
    await escCloses(page, 'the QR code');

    await page.go('/storage');
    await page.click('Erase everything in this browser');
    await escCloses(page, 'erasing everything');
    assert.equal(await page.run(() => document.activeElement?.getAttribute('aria-label')), 'Erase everything in this browser');
    assert.ok(await page.run((doc) => window.parts('storage/documents').hasDocument(doc), id), 'Esc erased nothing');

    await page.go(`/version?doc=${id}`);
    await page.click('Create snapshot');
    await escCloses(page, 'naming a snapshot');
    assert.match(await page.run(() => document.activeElement?.innerText ?? ''), /Create snapshot/, 'not left on the field that had autoFocus');
    await page.click('Preview');
    await escCloses(page, 'a preview');
    await page.click('.history-compare-check', { nth: 0 });
    await page.click('.history-compare-check', { nth: 1 });
    await page.click('.history-compare-button');
    await escCloses(page, 'a comparison');

    // In the editor the ribbon's buttons leave the cursor in the text, so that is where it goes back to.
    const inText = () => page.run(() => Boolean(document.activeElement?.closest('.ProseMirror')));
    await page.edit(id);
    await page.click('.editor-mode-tab', { nth: 4 });
    await page.select('boils');
    await page.click('Insert citation');
    await escCloses(page, 'inserting a citation');
    assert.ok(await inText(), 'back in the text after the citation box');
    await page.click('.editor-mode-tab', { nth: 2 });
    await page.select('boils');
    await page.click('Insert or edit link');
    await escCloses(page, 'a link');
    assert.ok(await inText(), 'back in the text after the link box');

    // An Esc on an open list closes the list; the dialog around it takes the next one.
    await page.click('.editor-file-tab');
    await page.click('Save as');
    await page.click('#file-dialog-type');
    await page.waitFor(() => document.querySelector('#file-dialog-type').matches(':open'));
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('#file-dialog-type').matches(':open'));
    await page.click('#file-dialog-type');
    await page.click('#file-dialog-type option[value="Report"]');
    await page.waitFor(() => document.querySelector('#file-dialog-type').value === 'Report');
    await escCloses(page, 'Save as');
  });

  visitor('every button and link on the front page opens a page or a part of it', async (page) => {
    await page.open('/');
    const nowhere = await page.run(() => [...document.querySelectorAll('a[href^="#"]')]
      .map((link) => link.getAttribute('href').slice(1))
      .filter((id) => !id || !document.getElementById(id)));
    assert.deepEqual(nowhere, [], 'every link on the page has a part of the page to go to');
    const pages = {
      'Fix My Citation': '/signup', 'Start Editing Securely': '/signup', 'Catch Contradictions': '/signup', 'Check my Document': '/signup',
      'Fix my Flow': '/signup', 'Cut the Clutter': '/signup', 'Share Securely': '/signup', 'Fill the Gaps': '/signup',
      'Start writing': '/signup', 'Get started': '/signup', 'Sign in': '/login', Dashboard: '/login', Plans: '/pricing',
    };
    for (const [name, address] of Object.entries(pages)) {
      await page.open('/');
      await page.click(name);
      await page.at(address);
    }
    await page.open('/');
    await page.click('Contact');
    await page.waitFor(() => location.hash === '#contact');
    assert.deepEqual(await page.run(() => [...document.querySelectorAll('#contact a')].map((link) => link.getAttribute('href'))), ['mailto:documend@gmail.com'], 'only an address that reaches the team');
    assert.equal(await page.run(() => document.querySelectorAll('[role="dialog"], form').length), 0, 'no box that asks for an address and keeps it nowhere');

    await page.resize(375, 800);
    await page.open('/');
    await page.click('Open menu');
    await page.click('Sign in');
    await page.at('/login');
  });
});

describe('accounts', { concurrency: 4 }, () => {
  visitor('signing up says what is missing, then opens the workspace', async (page) => {
    await page.open('/signup');
    await page.click('.signup-submit');
    await page.sees('What should we call you?');
    await page.fill('#first-name', 'Amna');
    await page.fill('#last-name', 'Khan');
    await page.fill('#email', 'not-an-email');
    await page.fill('#password', 'short');
    await page.click('.signup-submit');
    await page.sees('Try a valid email address.');
    await page.sees('Use at least 8 characters.');
    await page.fill('#email', 'amna@example.test');
    await page.fill('#password', 'a made-up password');
    await page.click('.signup-submit');
    await page.at('/dashboard');
    await page.sees('Hello, Amna');
  });

  member('an email that already has an account is refused, and says why', async (page) => {
    await page.go('/signup');
    for (const [field, value] of Object.entries({ 'first-name': 'Second', 'last-name': 'Person', email: page.account.email, password: 'a made-up password' })) await page.fill(`#${field}`, value);
    await page.click('.signup-submit');
    await page.sees('already');
    assert.equal(await page.run(() => location.pathname), '/signup');
  });

  member('a wrong password is refused, and the right one opens the workspace', async (page) => {
    const other = await app.person();
    await other.open('/login');
    await other.fill('#login-email', page.account.email);
    await other.fill('#login-password', 'not the password');
    await other.click('.login-submit');
    await other.waitFor(() => /not right|wrong|incorrect|do not match|does not match/i.test(document.body.innerText));
    assert.equal(await other.run(() => location.pathname), '/login');
    await other.fill('#login-password', page.account.password);
    await other.click('.login-submit');
    await other.at('/dashboard');
    await other.close();
  });

  member('“Remember me” decides whether the session is kept after the tab closes', async (page) => {
    for (const remember of [false, true]) {
      const other = await app.person();
      await other.open('/login');
      if (remember) await other.click('.login-remember');
      await other.fill('#login-email', page.account.email);
      await other.fill('#login-password', page.account.password);
      await other.click('.login-submit');
      await other.at('/dashboard');
      const kept = await other.run(() => [localStorage, sessionStorage].map((place) => Boolean(place.getItem('documend.refreshToken'))));
      assert.deepEqual(kept, [remember, !remember]);
      await other.close();
    }
  });

  member('logging out asks, then closes the workspace and forgets the session', async (page) => {
    await page.click('Log out');
    await page.sees('Take a quiet exit?');
    await page.press('Escape');
    await page.loses('Take a quiet exit?');
    await page.click('Log out');
    await page.click('.dash-btn-dark');
    await page.at('/');
    assert.equal(await page.run(() => localStorage.getItem('documend.refreshToken') ?? sessionStorage.getItem('documend.refreshToken')), null);
    await page.go('/documents');
    await page.at('/login');
  });

  member('signing out everywhere ends the session on the other device too, and keeps the documents', async (page) => {
    const phone = await app.person();
    await app.signIn(phone, page.account);
    const id = await phone.seed('Still here', '<p>Words.</p>');
    await page.go('/settings');
    await page.click('Sign out everywhere');
    await page.asked(/every device/);
    await page.at('/login');
    await phone.reload();
    await phone.at('/login');
    assert.equal((await stored(phone, id)).content, '<p>Words.</p>');
    await phone.close();
  });

  member('a new name shows everywhere at once', async (page) => {
    await page.go('/settings');
    await page.fill('#set-name', 'Bilal Ahmed');
    await page.click('Save your name');
    await page.waitFor(() => document.querySelector('header')?.innerText.includes('Bilal'));
    await page.go('/dashboard');
    await page.sees('Hello, Bilal');
  });

  member('changing the password: two that differ, a wrong old one, then one that works', async (page) => {
    await page.go('/set-password');
    const put = async (...values) => {
      for (const [index, value] of values.entries()) await page.fill(`.setpw-field:nth-of-type(${index + 1}) input`, value);
      await page.click('Save password');
    };
    await put('wrong', 'a newer password', 'a different one');
    await page.sees('The two passwords do not match.');
    await put('wrong', 'a newer password', 'a newer password');
    await page.waitFor(() => /password/i.test(document.querySelector('.setpw-error')?.innerText ?? ''));
    await put(page.account.password, 'a newer password', 'a newer password');
    await page.at('/dashboard');
    const login = (password) => fetch(`${app.api.url}/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: page.account.email, password }),
    });
    assert.deepEqual([(await login('a newer password')).status, (await login(page.account.password)).status], [200, 401]);
  });

  member('closing the account needs the word DELETE, then removes everything', async (page) => {
    await page.seed('Private thesis', '<p>Words.</p>');
    await page.go('/settings');
    await page.click('Close account');
    await page.fill('#ask-word', 'delete');
    await page.press('Enter');
    assert.ok(await page.run(() => document.querySelector('.ask-danger').disabled), 'the wrong word');
    assert.equal(await howMany(page), 1);
    await page.asked(/Type DELETE/i, 'DELETE');
    await page.waitFor(() => location.pathname !== '/settings' && !localStorage.getItem('documend.refreshToken'));
    assert.ok(!app.api.database.rowsOf('User').some(({ email }) => email === page.account.email));
    assert.equal(await howMany(page), 0);
  });

  visitor('asking for a password link checks the address first', async (page) => {
    await page.open('/forgot-password');
    await page.fill('#reset-email', 'not an address');
    await page.press('Enter');
    await page.sees('That does not look like an email address.');
  });
});

describe('documents', { concurrency: 4 }, () => {
  member('a new document takes a name, a type and a folder, and what is typed is there after a reload', async (page) => {
    await page.go('/create-folder');
    await page.fill('#folder-name', 'Thesis files');
    await page.click('.folder-primary');
    await page.sees('Folder created');
    await page.go('/create-document');
    await page.waitFor(() => document.activeElement?.id === 'newdoc-name');
    await page.fill('#newdoc-name', 'Chapter one');
    await page.click('Report');
    await page.click('Thesis files');
    await page.click('.newdoc-primary');
    await page.at('/editor');
    await page.waitFor(() => document.querySelector('.ProseMirror[contenteditable="true"]'));
    await page.click('.ProseMirror');
    await page.type('The first sentence.');
    await page.press('Enter');
    await page.type('The second one.');
    await page.sees('Saved on this device');
    await page.reload();
    await page.waitFor(() => document.querySelector('.ProseMirror')?.innerText.includes('The second one.'));
    const doc = await stored(page, await openId(page));
    assert.deepEqual([doc.title, doc.type, doc.wordCount, doc.content], ['Chapter one', 'Report', 6, '<p>The first sentence.</p><p>The second one.</p>']);
    assert.notEqual(doc.folderId, 'root');
  });

  member('undo never reaches the document that was open before', async (page) => {
    const first = await page.seed('First', '<p>Text of the first.</p>');
    const second = await page.seed('Second', '<p>Text of the second.</p>');
    await page.edit(first);
    await page.click('.ProseMirror');
    await page.type('Typed. ');
    await page.choose('.editor-document-select select', second);
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.includes('second'));
    await page.click('.ProseMirror');
    await page.press('Control+z', 4);
    assert.equal(await page.text(), 'Text of the second.');
    assert.match((await stored(page, first)).content, /Typed\. /);
  });

  member('the type chosen in Settings is the one a new document starts with', async (page) => {
    await page.go('/settings');
    await page.click('Document types');
    await page.run(() => [...document.querySelectorAll('h3')].find((node) => node.innerText === 'Legal').parentElement.querySelector('.set-v2-bp-use-btn').click());
    await page.waitFor(async () => (await window.parts('settings/preferences').getPreference('defaultKind')) === 'Legal');
    await page.go('/create-document');
    await page.fill('#newdoc-name', 'Agreement');
    await page.sees('Agreement · Legal');
    await page.click('.newdoc-primary');
    await page.at('/editor');
    assert.equal((await stored(page, await openId(page))).type, 'Legal');
  });

  member('the dashboard counts documents, and can open and delete them', async (page) => {
    await page.sees('No documents yet');
    const id = await page.seed('One', '<p>Four words in here.</p>');
    await page.seed('Two');
    await page.sees('4 words across');
    await page.click('Delete One');
    await page.asked(/“One” and its saved versions/, false);
    assert.ok(await stored(page, id), 'answering no keeps it');
    await page.click('Delete One');
    await page.asked(/“One” and its saved versions/);
    await page.sees('“One” was deleted.');
    assert.equal(await howMany(page), 1);
    await page.click('[aria-label="Open Two"]');
    await page.at('/editor');
  });

  member('marking a document as done is counted, and can be taken back', async (page) => {
    await page.seed('One');
    await page.go('/documents');
    await page.click('Mark One as done');
    await page.sees('marked as done');
    await page.go('/dashboard');
    await page.sees('100%');
    await page.go('/documents');
    await page.click('Put One back in progress');
    await page.sees('is back in progress');
  });

  member('My documents: searching by title, and choosing a type', async (page) => {
    await page.seed('Water quality', '', { type: 'Report' });
    await page.seed('Solar panels');
    await page.go('/documents');
    await page.fill('[type="search"]', 'solar');
    await page.loses('Water quality');
    await page.sees('Solar panels');
    await page.fill('[type="search"]', 'nothing like this');
    await page.sees('Nothing here matches');
    await page.click('Show every document');
    await page.sees('Water quality');
    await page.click('.docs-chip:nth-of-type(5)');
    await page.loses('Solar panels');
    await page.sees('Water quality');
  });

  member('My documents: the search box looks at titles, types and tags, as it says', async (page) => {
    await page.seed('Chapter one', '<p>The mitochondria is here.</p>');
    await page.go('/documents');
    assert.equal(await page.run(() => document.querySelector('[type="search"]').placeholder), 'Search by title, type or tag');
    await page.fill('[type="search"]', 'chapter');
    await page.waitFor(() => document.body.innerText.includes('Chapter one'));
    await page.fill('[type="search"]', 'thesis');
    await page.waitFor(() => document.body.innerText.includes('Chapter one'));
    await page.fill('[type="search"]', 'mitochondria');
    await page.sees('Nothing here matches');
  });

  member('folders: one inside another, and deleting a folder keeps what is in it', async (page) => {
    await page.go('/documents');
    const { outer, inner } = await page.run(async () => {
      const { createFolder } = window.parts('storage/folders');
      const parent = await createFolder({ name: 'Thesis parts' });
      return { outer: parent.id, inner: (await createFolder({ name: 'Drafts', parentId: parent.id })).id };
    });
    const id = await page.seed('In the inner folder', '', { folderId: inner });
    await page.click('.docs-folder-grid button');
    await page.waitFor(() => document.querySelector('.docs-title').innerText === 'Thesis parts');
    await page.click('.docs-folder-grid button');
    await page.sees('In the inner folder');
    assert.equal(await page.run(() => document.querySelector('.docs-title').innerText), 'Drafts');
    await page.click('Delete folder');
    await page.asked(/“Drafts” will be deleted.*move up to Thesis parts/);
    await page.sees('Its contents moved up to Thesis parts');
    assert.equal((await stored(page, id)).folderId, outer);
  });

  member('a copy gets a name of its own, and changing it leaves the original alone', async (page) => {
    const id = await page.seed('Chapter one', '<p>The original.</p>');
    await page.go('/documents');
    await page.click('[aria-label="Make a copy of Chapter one"]');
    await page.sees('Copied as “Chapter one (copy)”');
    await page.click('[aria-label="Make a copy of Chapter one"]');
    await page.sees('Copied as “Chapter one (copy 2)”');
    const copied = await page.run(async () => {
      const { getDocument, listDocuments, updateDocument } = window.parts('storage/documents');
      const copy = await getDocument((await listDocuments()).find(({ title }) => title === 'Chapter one (copy)').id);
      await updateDocument(copy.id, { content: '<p>Changed.</p>' });
      return copy.content;
    });
    assert.equal(copied, '<p>The original.</p>');
    assert.equal((await stored(page, id)).content, '<p>The original.</p>');
  });

  member('the Basic plan stops at 50 documents, whichever way one is made', async (page) => {
    for (let count = 1; count <= 50; count += 1) await page.seed(`Document ${count}`);
    await page.go('/create-document');
    await page.fill('#newdoc-name', 'One too many');
    await page.click('.newdoc-primary');
    await page.sees('The Basic plan keeps 50 documents');
    await page.go('/documents');
    await page.click('[aria-label="Make a copy of Document 1"]');
    await page.sees('The Basic plan keeps 50 documents');
    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile('one-more.txt', 'Some text.'));
    await page.click('Import document');
    await page.sees('The Basic plan keeps 50 documents');
    assert.equal(await howMany(page), 50);
  });

  member('with the keyboard alone: the name box has the cursor, Enter makes the document, and the page gets the cursor', async (page) => {
    await page.go('/create-document');
    await page.waitFor(() => document.activeElement?.id === 'newdoc-name');
    await page.type('Typed with keys');
    await page.press('Enter');
    await page.at('/editor');
    await page.waitFor(() => document.activeElement?.matches('.ProseMirror[contenteditable="true"]'));
    await page.type('No mouse.');
    await page.sees('Saved on this device');
  });

  member('File menu: rename, move to a folder, details and delete', async (page) => {
    const folder = await page.run(async () => (await window.parts('storage/folders').createFolder({ name: 'Archive' })).id);
    const id = await page.seed('Old name', '<p>Words.</p>');
    await page.edit(id);
    const file = async (item) => { await page.click('.editor-file-tab'); await page.click(item); };
    await file('Rename…');
    await page.waitFor(() => { const box = document.activeElement; return box?.id === 'file-dialog-name' && box.selectionStart === 0 && box.selectionEnd === box.value.length; });
    await page.fill('#file-dialog-name', 'New name');
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.editor-document-select select').selectedOptions[0].text === 'New name');
    await file('Move to folder…');
    await page.choose('#file-dialog-folder', folder);
    await page.click('.dash-modal .dash-btn-primary');
    await page.waitFor(() => !document.querySelector('.dash-modal'));
    await file('Document details');
    await page.waitFor(() => document.querySelector('.editor-details')?.innerText.includes('Archive'));
    await page.press('Escape');
    const doc = await stored(page, id);
    assert.deepEqual([doc.title, doc.folderId], ['New name', folder]);
    await file('.editor-file-menu-danger');
    await page.asked(/“New name” and its saved versions/);
    await page.waitFor(async (gone) => !(await window.parts('storage/documents').hasDocument(gone)), id);
  });
});

describe('files in and out', { concurrency: 4 }, () => {
  /** Imports a file through the Upload page and gives the document it became. */
  async function importing(page, name, content) {
    await page.go('/dashboard'); // a fresh Upload page, also the second time
    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile(name, content));
    await page.sees('ready to import');
    await page.click('Import document');
    await page.sees('The original file was not changed');
    return page.run(async (title) => {
      const { getDocument, listDocuments } = window.parts('storage/documents');
      return getDocument((await listDocuments()).find((item) => item.title === title).id);
    }, name.split('.')[0]);
  }

  member('text and Markdown files become documents, with their headings and lists', async (page) => {
    const notes = await importing(page, 'notes.txt', 'First line.\n\nSecond <b>line</b>.');
    assert.equal(notes.content, '<p>First line.</p><p>Second &lt;b&gt;line&lt;/b&gt;.</p>');
    assert.equal(notes.source, 'imported');
    const paper = await importing(page, 'paper.md', '# Methods\n\nWe used **forty** samples.\n\n- one\n- two');
    assert.match(paper.content, /<h1[^>]*>Methods<\/h1>.*<strong>forty<\/strong>.*<ul>.*one.*two/s);
  });

  member('files DocuMend cannot read are refused, with the reason', async (page) => {
    await page.go('/upload');
    await page.waitFor(() => document.querySelector('input[type=file]'));
    await page.attach('input[type=file]', await app.makeFile('scan.pdf', '%PDF-1.4'));
    await page.sees('That file type is not supported');
    await page.attach('input[type=file]', await app.makeFile('huge.txt', Buffer.alloc(20 * 1024 * 1024 + 1, 'a')));
    await page.sees('over the 20 MB limit');
    await page.attach('input[type=file]', await app.makeFile('empty.docx', ''));
    await page.sees('That file is empty');
    await page.attach('input[type=file]', await app.makeFile('broken.docx', 'this is not a Word file'));
    await page.sees('ready to import');
    await page.sees('23 B');
    await page.click('Import document');
    await page.sees('could not be opened. It may be damaged');
    assert.doesNotMatch(await page.run(() => document.querySelector('.upload-page').innerText), /zip|central directory|end of data/i);
    assert.equal(await howMany(page), 0);
  });

  member('a document saved as Word and as text comes back with the same words', async (page) => {
    await page.edit(await page.seed('Results', '<h1>Results</h1><p>We asked <strong>forty</strong> people — in Lahore.</p><ul><li><p>one</p></li><li><p>two</p></li></ul>'));
    await page.click('[title="Download as a Word file"]');
    const word = await page.download('Results.docx');
    await page.click('.editor-file-tab');
    await page.click('.editor-file-menu [aria-haspopup="menu"]');
    await page.click('Plain text (.txt)');
    assert.match((await page.download('Results.txt')).toString(), /Results[\s\S]*We asked forty people — in Lahore\.[\s\S]*one[\s\S]*two/);
    const { content } = await importing(page, 'Again.docx', word);
    assert.match(content, /<h1[^>]*>Results<\/h1>.*<strong>forty<\/strong> people — in Lahore\..*<li>.*one.*two/s);
  });
});

describe('the editor', { concurrency: 4 }, () => {
  const inside = (page) => page.run(() => document.querySelector('.ProseMirror').innerHTML);

  member('bold, italic and underline, from the toolbar and from the keyboard', async (page) => {
    await page.edit(await page.seed('A', '<p>one two three</p>'));
    await page.select('one');
    await page.click('Bold (Ctrl+B)');
    await page.select('two');
    await page.press('Control+i');
    await page.select('three');
    await page.press('Control+u');
    await page.waitFor(() => document.querySelector('.ProseMirror u'));
    assert.match(await inside(page), /<strong>one<\/strong> <em>two<\/em> <u>three<\/u>/);
  });

  member('headings, lists and alignment change the paragraph they are in', async (page) => {
    await page.edit(await page.seed('A', '<p>Methods</p><p>first</p><p>middle</p>'));
    await page.select('Methods');
    await page.click('Apply the Heading 1 style');
    await page.select('first');
    await page.click('Bullets');
    await page.select('middle');
    await page.click('Center');
    await page.waitFor(() => document.querySelector('.ProseMirror [style*="center"]'));
    assert.match(await inside(page), /<h1[^>]*>Methods<\/h1><ul[^>]*><li[^>]*><p[^>]*>first<\/p><\/li><\/ul><p[^>]*text-align: center[^>]*>middle/);
  });

  member('find goes from match to match, replace all changes every one, and closing it gives the cursor back', async (page) => {
    await page.edit(await page.seed('A', '<p>cat and cat and Cat</p>'));
    await page.click('Find (Ctrl+F)');
    await page.fill('#editor-find-input', 'cat');
    await page.sees('1 of 3');
    await page.press('Enter');
    await page.sees('2 of 3');
    await page.fill('#editor-replace-input', 'dog');
    await page.click('Replace all');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.trim() === 'dog and dog and dog');
    await page.fill('#editor-find-input', 'zebra');
    await page.sees('No matches');
    const cursorIn = (selector) => page.waitFor((where) => document.activeElement?.matches(where), selector);
    await page.press('Escape');
    await cursorIn('.ProseMirror');
    await page.press('Control+f');
    await cursorIn('#editor-find-input');
    await page.click('.ProseMirror p');
    await cursorIn('.ProseMirror');
    await page.press('Control+f'); // it is open already
    await cursorIn('#editor-find-input');
  });

  member('a table can be added, made bigger and removed', async (page) => {
    await page.edit(await page.seed('A', '<p>Before</p>'));
    await page.select('Before');
    await page.click('.editor-mode-tab', { nth: 2 });
    await page.click('Insert 2 by 2 table');
    await page.waitFor(() => document.querySelectorAll('.ProseMirror tr').length === 2);
    await page.click('.ProseMirror td, .ProseMirror th');
    await page.click('Add row');
    await page.click('Add column');
    await page.waitFor(() => document.querySelectorAll('.ProseMirror tr').length === 3 && document.querySelector('.ProseMirror tr').children.length === 3);
    await page.click('Delete table');
    await page.waitFor(() => !document.querySelector('.ProseMirror table'));
  });

  member('a picture is kept inside the document, and one from the web is never fetched', async (page) => {
    await page.edit(await page.seed('A', '<p>Before</p><p><img src="https://tracker.example.test/pixel.png"></p>'));
    await page.select('Before');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.attach('input[type=file][accept*="image"]', await app.makeFile('dot.png', png));
    await page.waitFor(() => document.querySelector('.ProseMirror img[src^="data:image/"]'));
    assert.equal(await page.run(() => document.querySelectorAll('.ProseMirror img:not([src^="data:"])').length), 0);
    assert.ok(!page.requests.some(({ url }) => url.includes('tracker.example.test')));
  });

  member('a link gets a full address, and one that would run code is refused', async (page) => {
    await page.edit(await page.seed('A', '<p>our website</p>'));
    await page.select('website');
    await page.click('.editor-mode-tab', { nth: 2 });
    await page.click('Insert or edit link');
    await page.fill('#insert-dialog-value', 'javascript:alert(1)');
    await page.press('Enter');
    await page.sees('That is not a web address');
    await page.fill('#insert-dialog-value', 'example.com');
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.ProseMirror a')?.getAttribute('href') === 'https://example.com');
  });

  member('a mention leaves room for the next word, also on a slow computer; a page break starts a page, and at the start of a quote goes before it', async (page) => {
    await page.edit(await page.seed('A', '<p>Ask</p><blockquote><p>Quoted words.</p></blockquote>'));
    await page.run(() => { document.querySelector('.ProseMirror').focus(); getSelection().collapse(document.querySelector('.ProseMirror p').firstChild, 3); return new Promise((done) => { setTimeout(done, 60); }); });
    await page.click('.editor-mode-tab', { nth: 2 });
    await page.click('Mention a person');
    await page.fill('#insert-dialog-value', 'Dr Khan');
    // As on a slow computer: what is typed right after the dialog still belongs behind the mention.
    await page.run(() => { const real = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (work) => real(() => setTimeout(work, 150)); });
    await page.press('Enter');
    await page.type('today.');
    await page.waitFor(() => document.querySelector('.ProseMirror p').textContent === 'Ask @Dr Khan today.');
    await page.run(() => { document.querySelector('.ProseMirror').focus(); getSelection().collapse(document.querySelector('.ProseMirror blockquote p').firstChild, 0); return new Promise((done) => { setTimeout(done, 60); }); });
    await page.click('Insert page break');
    await page.waitFor(() => document.querySelector('.ProseMirror blockquote')?.previousElementSibling?.tagName === 'HR');
    assert.equal(await page.run(() => document.querySelectorAll('.ProseMirror blockquote hr').length), 0);
    await page.waitFor(() => document.querySelector('.editor-statusbar').innerText.includes('2 pages'));
  });

  member('a citation goes into the text, and its source into the reference list', async (page) => {
    await page.edit(await page.seed('A', '<p>Water boils at a lower temperature here.</p>'));
    await page.select('here');
    await page.click('.editor-mode-tab', { nth: 4 });
    await page.click('Insert citation');
    await page.click('APA');
    for (const [field, value] of Object.entries({ surname: 'Khan', given: 'Amna', year: '2021', title: 'Boiling water', venue: 'Journal of Heat', volume: '3', pages: '10-20' })) {
      await page.fill(`#cite-${field}`, value);
    }
    await page.click('Add source and insert citation');
    await page.waitFor(() => /\(Khan, 2021\)[\s\S]*References[\s\S]*Khan, A\. \(2021\)\. Boiling water/.test(document.querySelector('.ProseMirror').innerText));
    await page.waitFor(() => document.querySelector('#editor-citation-style')?.value === 'APA');
    // The document has a style now: the box goes straight to the source.
    await page.click('Insert citation');
    await page.waitFor(() => document.querySelector('#cite-surname') && !document.querySelector('.editor-citation-standards'));
    await page.press('Escape');
    // An edit to the source reaches its citation in the text, and removing it takes the citation too.
    await page.click('Manage sources');
    await page.click('Edit this source');
    await page.run(() => {
      const box = document.querySelector('.editor-citation-edit-text');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, box.value.replace('2021', '2018'));
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('.editor-citation-entry.is-editing .dash-btn-primary');
    await page.waitFor(() => /here \(Khan, 2018\)\.[\s\S]*Khan, A\. \(2018\)/.test(document.querySelector('.ProseMirror').innerText));
    await page.click('Manage sources');
    await page.click('Remove this source');
    await page.asked(/The source and its citations/);
    await page.waitFor(() => document.querySelector('.ProseMirror p').innerText === 'Water boils at a lower temperature here.' && !document.querySelector('.ProseMirror').innerText.includes('Khan'));
  });

  member('tracked changes are marked, and can be accepted or rejected', async (page) => {
    await page.edit(await page.seed('A', '<p>The old text.</p>'));
    await page.click('.editor-mode-tab', { nth: 5 });
    await page.click('Track changes');
    await page.select('old');
    await page.type('new');
    await page.waitFor(() => document.querySelector('.ProseMirror ins') && document.querySelector('.ProseMirror del'));
    await page.click('Reject all');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.trim() === 'The old text.');
    await page.select('old');
    await page.type('new');
    await page.waitFor(() => document.querySelector('.ProseMirror ins'));
    await page.click('Accept all');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.trim() === 'The new text.' && !document.querySelector('.ProseMirror ins'));
  });

  member('the checks find two numbers that disagree and a short sentence written twice, and one click repairs each', async (page) => {
    await page.edit(await page.seed('A', '<p>The sample has 40 students. Everyone answered. The sample has 50 students.</p>'));
    await page.sees('Numbers do not match');
    await page.click('Use 40 students everywhere');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.match(/40 students/g)?.length === 2);
    await page.loses('Numbers do not match');

    await page.go('/documents');
    await page.edit(await page.seed('B', '<p>There are 3 beaches in the country</p><p>It is warm.</p>'));
    await page.click('.ProseMirror p:last-child');
    await page.press('End');
    await page.waitFor(() => document.querySelector('.ProseMirror').editor.state.selection.$from.parent.textContent === 'It is warm.');
    await page.press('Enter');
    await page.type('There are 3 beaches in the country');
    await page.sees('Sentence 3 repeats sentence 1 word for word.');
    await page.click('Delete the repeat');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.match(/beaches/g)?.length === 1);
    await page.loses('word for word');
  });

  member('the language model downloads on while pages change and after a failure, and asks before it is removed', async (page) => {
    const asked = [];
    let letGo;
    let broken = true;
    await page.standIn('https://huggingface.co/*', ({ url }) => {
      asked.push(url.split('/').slice(4).join('/'));
      if (!url.endsWith('nli-deberta-v3-xsmall/resolve/main/tokenizer.json')) return { file: 'x'.repeat(3000) };
      if (broken) return undefined; // cannot be reached
      return new Promise((resolve) => { letGo = () => resolve({ file: 'x'.repeat(3000) }); });
    });
    const line = (text) => page.waitFor((wanted) => document.querySelector('.set-v2-model-row')?.innerText.includes(wanted), text);
    const settings = async () => { await page.go('/settings'); await page.click('Checks & storage'); };
    const isOn = () => page.run(() => [...document.querySelectorAll('.set-v2-switch')].find((node) => /Find contradictions/.test(node.innerText)).querySelector('input').checked);
    const id = await page.seed('A', '<p>One sentence.</p>');
    await settings();
    await page.sees('Contradictions in different words');
    assert.equal(asked.length, 0, 'nothing is fetched before it is switched on');
    await page.run(() => [...document.querySelectorAll('.set-v2-switch')].find((node) => /Find contradictions/.test(node.innerText)).querySelector('input').click());
    await line('could not be downloaded');
    broken = false;
    await page.click('Try again');
    await line('Downloading… 19%');
    await page.go('/storage');
    await page.sees('Downloading… 19%');
    await page.go('/documents');
    await page.edit(id);
    await page.sees('Downloading the language model… 19%');
    await settings();
    await line('Downloading… 19%');
    await page.waitFor(() => document.querySelector('[role="progressbar"]').ariaValueNow === '19');
    letGo();
    await line('Downloaded · 24 KB');
    assert.equal(asked.length, new Set(asked).size + 1, 'each file is fetched once, but for the one that failed');

    await page.click('Remove');
    await page.sees('Remove language model?');
    await page.press('Escape');
    await line('Downloaded');
    assert.ok(await isOn());
    await page.click('Remove');
    await page.click('.ask-dialog [type="submit"]');
    await page.sees('Language model removed.');
    await page.waitFor(() => !document.querySelector('.set-v2-model-row'));
    assert.ok(!await isOn(), 'left on, it would be downloaded again');
    assert.deepEqual(await page.run(() => caches.keys().then((names) => names.filter((name) => /transformers/.test(name)))), []);
  });

  member('the shared page with no document chosen says so', async (page) => {
    await page.go('/shared');
    await page.sees('No document was chosen');
    assert.ok(!await page.run(() => document.body.innerText.includes('Opening the document')));
  });

  member('Show me brings the finding to the middle of the page area', async (page) => {
    const filler = Array.from({ length: 60 }, (_, n) => `<p>Paragraph ${n + 1} says something plain about the work.</p>`).join('');
    await page.edit(await page.seed('A', `${filler}<p>This is the the end.</p>${filler}`));
    await page.sees('Repeated word');
    await page.run(() => [...document.querySelectorAll('.editor-issues > *')].find((node) => node.innerText.includes('Repeated word')).querySelector('.action-source').click());
    await page.waitFor(() => {
      const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
      if (!range || !range.toString().includes('the')) return false;
      let box = document.querySelector('.ProseMirror').parentElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const area = box ? box.getBoundingClientRect() : { top: 0, height: innerHeight };
      return Math.abs(range.getBoundingClientRect().top - (area.top + area.height / 2)) < area.height * 0.2;
    });
  });

  member('a finding can be ignored, and a check can be switched off for good', async (page) => {
    const id = await page.seed('A', '', { type: 'Other' });
    await page.edit(id);
    await page.click('.ProseMirror');
    await page.type('Two  spaces here. The the same word.');
    await page.sees('Saved on this device');
    await page.sees('Extra space');
    await page.sees('Repeated word');
    await page.run(() => [...document.querySelectorAll('.editor-issues > *')].find((node) => node.innerText.includes('Repeated word')).querySelector('.action-ignore').click());
    await page.loses('Repeated word');
    await page.go('/settings');
    await page.click('Checks & storage');
    await page.waitFor(() => [...document.querySelectorAll('label')].some((node) => node.textContent.includes('Extra space')));
    await page.run(() => [...document.querySelectorAll('label')].find((node) => node.textContent.includes('Extra space')).click());
    await page.waitFor(async () => (await window.parts('settings/preferences').getPreference('mutedChecks')).length === 1);
    await page.reload();
    await page.edit(id);
    await page.sees('Repeated word'); // ignoring one lasts until the page is loaded again
    assert.ok(!await page.run(() => document.querySelector('.editor-issues').innerText.includes('Extra space')));
  });

  member('Structure says which sections a thesis still needs, and can add one', async (page) => {
    await page.edit(await page.seed('A', '<h1>Introduction</h1><p>We begin here with some words.</p><h1>Conclusion</h1><p>We end here with some words.</p>'));
    await page.sees('“Abstract” section is missing');
    await page.click('Add “Abstract” heading');
    await page.waitFor(() => [...document.querySelectorAll('.ProseMirror h1')].some((node) => node.innerText === 'Abstract'));
    await page.click('.editor-review-tabs button:nth-of-type(2)');
    await page.sees('Document outline');
  });

  member('the privacy scan lists emails and phone numbers', async (page) => {
    await page.edit(await page.seed('A', '<p>Write to amna@example.test or call 0300 1234567.</p>'));
    await page.click('Privacy');
    await page.waitFor(() => ['amna@example.test', '0300 1234567'].every((detail) => document.querySelector('.privacy-insight')?.innerText.includes(detail)));
  });

  member('the word count, the zoom and the review panel follow what is done', async (page) => {
    await page.edit(await page.seed('A', `<p>${'word '.repeat(700)}</p>`));
    // The findings make the panel longer. Its buttons stay where they are, or a click would miss them.
    const left = () => page.run(() => document.querySelector('.editor-review-collapse').getBoundingClientRect().left);
    await page.waitFor(() => document.querySelector('.editor-review-collapse')?.getBoundingClientRect().left > 0);
    const before = await left();
    await page.waitFor(() => document.querySelectorAll('.editor-heatmap-mark').length > 5);
    assert.equal(await left(), before);
    await page.sees('700 words');
    await page.click('.editor-zoom [aria-label="Zoom in"]');
    await page.sees('110%');
    await page.click('Collapse review panel');
    await page.waitFor(() => !document.querySelector('.editor-review-panel')?.getClientRects().length);
    await page.click('Review panel');
    await page.waitFor(() => document.querySelector('.editor-review-panel')?.getClientRects().length);
  });

  member('the same document in two tabs: the other tab shows the newer text, and nothing typed is lost', async (page) => {
    const id = await page.seed('Two tabs', '<p>First line.</p>');
    await page.edit(id);
    const second = await page.tab();
    const shows = (tab, words) => tab.waitFor((wanted) => document.querySelector('.ProseMirror')?.innerText.includes(wanted), words);
    try {
      await second.open('/dashboard');
      await second.run(() => { // its own saves wait while `held` is set
        const { setTimeout: later, setInterval: again } = window;
        window.setTimeout = (work, ms, ...rest) => later(function due() {
          if (window.held && ms === 1000) later(due, 50);
          else work(...rest);
        }, ms);
        window.setInterval = (work, ms, ...rest) => again(() => { if (!window.held) work(...rest); }, ms);
      });
      await second.edit(id);
      // Typed in one tab: the other shows it, as nothing of its own waits to be saved.
      await second.click('.ProseMirror');
      await second.press('End');
      await second.type(' From tab two.');
      await shows(page, 'From tab two.');
      // Typed in both, and saved in one while the other still waits: the text that is replaced goes to Version history.
      await page.click('.ProseMirror');
      await page.press('End');
      await second.press('End');
      await second.run(() => { window.held = true; });
      await second.type(' Two.');
      await page.type(' One.');
      await page.press('Control+s');
      await page.waitFor(async (doc) => (await window.parts('storage/documents').getDocument(doc)).content.includes('One.'), id);
      await second.run(() => { window.held = false; });
      await second.sees('also changed in another tab');
      await shows(page, 'Two.');
      const kept = await page.run(async (doc) => {
        const { getVersionText, listVersions } = window.parts('storage/versions');
        const versions = (await listVersions(doc)).filter((version) => version.label === 'Before a change in another tab');
        return Promise.all(versions.map(getVersionText));
      }, id);
      assert.ok(kept.some((html) => html.includes('One.')), kept.join(' | '));
    } finally {
      await second.close();
    }
  });

  member('Paste on the ribbon keeps the formatting and tidies a Word list; Paste text only brings the words alone', async (page) => {
    await page.edit(await page.seed('A', '<p>start</p>'));
    await page.allowClipboard();
    const copy = (html, text) => page.run(async (markup, words) => {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([markup], { type: 'text/html' }), 'text/plain': new Blob([words], { type: 'text/plain' }) })]);
    }, html, text);
    await page.select('start');
    await copy('<p>Some <strong>bold</strong> words</p>', 'Some bold words');
    await page.click('Paste');
    await page.waitFor(() => document.querySelector('.ProseMirror strong')?.textContent === 'bold');
    await copy('<p>Plain <em>please</em></p>', 'Plain please');
    await page.click('Paste options');
    await page.click('Paste text only');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.includes('Plain please'));
    assert.equal(await page.run(() => document.querySelector('.ProseMirror em')), null, 'no formatting with Paste text only');
    await page.select('Plain please');
    await copy(WORD_LIST, 'Shopping');
    await page.click('Paste');
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.includes('Eat'));
    const html = await inside(page);
    assert.match(html, /<ul><li><p>Apples<\/p><ul><li><p>Green ones<\/p><\/li><\/ul><\/li><li><p>Pears<\/p><\/li><\/ul>/);
    assert.doesNotMatch(html, /·|Symbol|mso-/);
  });

  member('a list pasted from Word is a real list, with its levels', async (page) => {
    await page.edit(await page.seed('A', '<p>start</p>'));
    await page.select('start');
    await page.run((html) => {
      const data = new DataTransfer();
      data.setData('text/html', html);
      data.setData('text/plain', 'Shopping');
      document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, WORD_LIST);
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.includes('Eat'));
    const html = await inside(page);
    assert.match(html, /<ul><li><p>Apples<\/p><ul><li><p>Green ones<\/p><\/li><\/ul><\/li><li><p>Pears<\/p><\/li><\/ul><p>Then:<\/p><ol><li><p>Wash <em>them<\/em><\/p><\/li><li><p>Eat<\/p><\/li><\/ol>/);
    assert.doesNotMatch(html, /·|Symbol|Courier|mso-|text-indent/);
  });

  member('an Urdu paragraph sits on the right and its words are not marked as misspelled', async (page) => {
    await page.edit(await page.seed('A', '<p>یہ ایک مختصر پیراگراف ہے۔ ہم اردو میں لکھ رہے ہیں۔</p><p>An English line, with a mistaek.</p>'));
    await page.waitFor(() => document.querySelector('.ProseMirror .editor-heatmap-mark')); // the checks have run
    const sides = await page.run(() => [...document.querySelectorAll('.ProseMirror p')].map((paragraph) => {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const text = range.getBoundingClientRect();
      const box = paragraph.getBoundingClientRect();
      return { left: Math.round(text.left - box.left), right: Math.round(box.right - text.right) };
    }));
    assert.ok(sides[0].right < 4 && sides[0].left > 40, JSON.stringify(sides));
    assert.ok(sides[1].left < 4 && sides[1].right > 40, JSON.stringify(sides));
    const marked = await page.run(() => [...document.querySelectorAll('.ProseMirror .editor-heatmap-mark')].map((mark) => mark.textContent));
    assert.deepEqual(marked, ['mistaek']);
  });

  member('nothing that is pasted can bring code with it', async (page) => {
    await page.edit(await page.seed('A', '<p>start</p>'));
    await page.select('start');
    await page.run(() => {
      const data = new DataTransfer();
      data.setData('text/html', '<p onclick="window.hit=1">safe<img src=x onerror="window.hit=1"><a href="javascript:window.hit=1">link</a></p><script>window.hit=1</script>');
      document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitFor(() => document.querySelector('.ProseMirror').innerText.includes('safe'));
    assert.equal(await page.run(() => window.hit ?? 0), 0);
    assert.ok(!/onclick|onerror|javascript:|<script/i.test(await inside(page)));
  });
});

describe('versions', { concurrency: 4 }, () => {
  const card = (page, words, button) => page.run((wanted, selector) => [...document.querySelectorAll('.history-version-card')].find((node) => node.innerText.includes(wanted)).querySelector(selector).click(), words, button);

  member('a snapshot can be named, compared and restored, and the newer text is kept', async (page) => {
    const id = await page.seed('A', '<p>The first text.</p>');
    await page.go(`/version?doc=${id}`);
    await page.click('Create snapshot');
    await page.fill('[placeholder^="e.g. Before supervisor"]', 'Before review');
    await page.press('Enter');
    await page.sees('Before review');
    await page.run(async (doc) => window.parts('storage/documents').updateDocument(doc, { content: '<p>The second text.</p>', wordCount: 3 }), id);
    await card(page, 'Before review', 'input[type=checkbox]');
    await page.run(async (doc) => window.parts('storage/versions').createVersion(doc, { label: 'Later' }), id);
    await page.sees('Later');
    await card(page, 'Later', 'input[type=checkbox]');
    await page.click('Compare changes');
    await page.waitFor(() => ['first', 'second'].every((word) => document.querySelector('[role=dialog]')?.innerText.includes(word)));
    await page.click('Close comparison');
    await card(page, 'Before review', '[title^="Restore"]');
    await page.asked(/Restore v1\?/, false);
    assert.equal((await stored(page, id)).content, '<p>The second text.</p>');
    await card(page, 'Before review', '[title^="Restore"]');
    await page.asked(/Restore v1\?/);
    await page.sees('The text it replaced was kept as a version');
    assert.equal((await stored(page, id)).content, '<p>The first text.</p>');
  });

  member('the filter shows its choice, and search finds a time', async (page) => {
    const id = await page.seed('A', '<p>Words.</p>');
    await page.run(async (doc) => { await window.parts('storage/versions').createVersion(doc, { label: 'Named' }); }, id);
    await page.go(`/version?doc=${id}`);
    await page.sees('Named');
    const ticked = () => page.run(() => [...document.querySelectorAll('.history-filter-menu button')].filter((button) => button.querySelector('svg')).map((button) => button.innerText.trim()));
    await page.click('.history-filter-wrap > button');
    assert.deepEqual(await ticked(), ['All versions']);
    await page.click('.history-filter-menu button:nth-of-type(3)');
    await page.click('.history-filter-wrap > button');
    assert.deepEqual(await ticked(), ['Manual snapshots']);
    await page.click('.history-filter-menu button:nth-of-type(1)');
    const time = await page.run(() => document.querySelector('.history-version-card')?.innerText.match(/\d{1,2}:\d{2}/)?.[0]);
    assert.ok(time);
    await page.fill('[placeholder*="Search"]', time);
    await page.sees('Named');
  });

  member('a version can be deleted, and the document stays', async (page) => {
    const id = await page.seed('A', '<p>Words.</p>');
    await page.run(async (doc) => { await window.parts('storage/versions').createVersion(doc, { label: 'Not needed' }); }, id);
    await page.go(`/version?doc=${id}`);
    await page.click('Delete v1');
    await page.asked(/Delete v1\?/);
    await page.loses('Not needed');
    assert.equal((await stored(page, id)).content, '<p>Words.</p>');
  });

  member('Basic keeps the ten newest automatic versions, and every named one', async (page) => {
    const id = await page.seed('A', '<p>0</p>');
    const kept = await page.run(async (doc) => {
      const { updateDocument } = window.parts('storage/documents');
      const { createVersion, listVersions, maybeAutoVersion } = window.parts('storage/versions');
      await createVersion(doc, { label: 'Named' });
      for (let text = 1; text <= 12; text += 1) {
        await updateDocument(doc, { content: `<p>${text}</p>` });
        await createVersion(doc, { kind: 'auto' });
      }
      await updateDocument(doc, { content: '<p>moments later</p>' });
      return { tooSoon: await maybeAutoVersion(doc), numbers: (await listVersions(doc)).map(({ number }) => number) };
    }, id);
    assert.deepEqual(kept, { tooSoon: null, numbers: [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 1] });
  });
});

describe('settings and storage', { concurrency: 4 }, () => {
  member('light or dark holds on every page and after a reload', async (page) => {
    const everywhere = async (dark) => {
      for (const address of ['/dashboard', '/documents', '/settings', '/storage', '/share', '/editor']) {
        await visit(page, address, WORKSPACE[address]);
        await page.waitFor((wanted) => document.querySelector('.dash-shell').classList.contains('dash-dark') === wanted, dark);
      }
    };
    await everywhere(true); // how it starts
    await page.go('/dashboard');
    await page.click('Dark mode');
    await page.sees('Light mode');
    await page.reload();
    await everywhere(false);
  });

  member('privacy mode hides titles, and is still on after a reload', async (page) => {
    await page.seed('A secret title');
    await page.click('Privacy mode');
    await page.waitFor(() => document.querySelector('.dash-private'));
    await page.reload();
    await page.go('/documents');
    await page.waitFor(() => document.querySelector('.dash-private') && [...document.querySelectorAll('.docs-grid *')].some((node) => /blur/.test(getComputedStyle(node).filter)));
  });

  member('nothing goes to other sites, and the online reference check starts switched off', async (page) => {
    await page.edit(await page.seed('A', '<p>Claim [1].</p><h1>References</h1><p>[1] A. Khan, "Boiling water," Journal of Heat, 2021. doi:10.1000/182</p>'));
    await page.waitFor(() => /Engine ready/.test(document.querySelector('.editor-statusbar')?.innerText ?? ''));
    assert.equal(await page.run(async () => window.parts('settings/preferences').getPreference('referenceLookup')), false);
    const outside = page.requests.filter(({ url }) => /^https?:/.test(url) && !/^https?:\/\/localhost|fonts\.(googleapis|gstatic)\.com/.test(url));
    assert.deepEqual(outside, []);
  });

  member('recent activity lists sign-ins and exports, without any title or text', async (page) => {
    await page.edit(await page.seed('A hidden title', '<p>Hidden words.</p>'));
    await page.click('[title="Download as a Word file"]');
    await page.download('A hidden title.docx');
    const { entries, intact } = await page.run(async () => {
      const { listEvents, logIsIntact } = window.parts('storage/auditLog');
      return { entries: await listEvents(), intact: await logIsIntact() };
    });
    assert.ok(entries.some(({ event }) => event === 'export'));
    assert.ok(!/hidden/i.test(JSON.stringify(entries)));
    assert.ok(intact);
    await page.go('/settings');
    await page.waitFor(() => document.querySelector('.set-v2-activity')?.innerText.includes('docx'));
  });

  member('erasing this browser asks first, then leaves the account and no documents', async (page) => {
    await page.seed('One', '<p>Words.</p>');
    await page.go('/storage');
    await page.click('Erase everything in this browser');
    await page.asked(/1 document and all saved versions/, false);
    assert.equal(await howMany(page), 1);
    await page.click('Erase everything in this browser');
    await page.asked(/1 document and all saved versions/);
    await page.sees('were erased');
    assert.equal(await howMany(page), 0);
    assert.ok(await page.run(() => localStorage.getItem('documend.refreshToken')));
  });

  member('the plans page says which plan this account has', async (page) => {
    await page.go('/pricing');
    await page.sees('This is your plan');
  });

  member('Help finds an article by a word in its title', async (page) => {
    await page.go('/help');
    await page.sees('Adding pictures');
    await page.fill('Search help', 'working with tables');
    await page.loses('Adding pictures');
    await page.sees('Working with tables');
  });
});

describe('pages in files of their own', { concurrency: 4 }, () => {
  visitor('the front page does not bring the editor or the sign-in service along', async (page) => {
    await page.open('/');
    const [files, code] = await page.run(async () => {
      const html = await (await fetch('/')).text();
      const names = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((found) => found[1]);
      return [names.length, (await Promise.all(names.map(async (name) => (await fetch(name)).text()))).join('')];
    });
    assert.ok(files > 0);
    assert.ok(code.includes('This page could not be loaded')); // it is the app's own code
    assert.ok(!code.includes('ProseMirror') && !code.includes('identitytoolkit'));
  });

  visitor('a page that cannot be loaded says so, and Try again opens it', async (page) => {
    await page.block('*/assets/Help-*.js');
    await page.open('/help');
    await page.sees('This page could not be loaded.');
    await page.block();
    await page.click('Try again');
    await page.waitFor(() => document.querySelector('.help-main-area'));
  });

  member('the other pages are fetched ahead, and open when their files are no longer there', async (page) => {
    await page.waitFor(() => ['Settings', 'Storage', 'Editor', 'NotFound'].every((name) => performance.getEntriesByType('resource').some((file) => file.name.includes(`/assets/${name}-`) && file.responseEnd)));
    const id = await page.seed('Still here', '<p>Words.</p>');
    await page.block('*/assets/*');
    await page.click('Settings');
    await page.sees('Account and preferences');
    await page.edit(id);
    await page.sees('Words.');
  });
});

describe('short messages', () => {
  member('a newer message stays its full time, also right after another one', async (page) => {
    await page.go('/features');
    await page.waitFor(() => document.querySelectorAll('.feat-switch input').length > 1);
    const shown = await page.run(async () => {
      const [first, second] = document.querySelectorAll('.feat-switch input');
      const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
      first.click();
      await wait(1500);
      second.click();
      const start = performance.now();
      await wait(100);
      const words = document.querySelector('.feat-toast')?.innerText;
      while (document.querySelector('.feat-toast') && performance.now() - start < 9000) await wait(30);
      return { words, time: performance.now() - start };
    });
    assert.match(shown.words, /stop flagging/);
    assert.ok(shown.time > 2500 && shown.time < 9000, `it was there for ${Math.round(shown.time)} ms`);
  });
});

describe('what a page begins with', { concurrency: 4 }, () => {
  member('Version history and Share begin with the newest document, also when the link names one that is gone', async (page) => {
    await page.seed('The older one', '<p>Words.</p>');
    await page.seed('The newer one', '<p>Words.</p>');
    const chosen = () => page.waitFor(() => [document.querySelector('h2 bdi'), ...[...document.querySelectorAll('select')].map((list) => list.selectedOptions[0])].some((node) => node?.textContent.includes('The newer one')));
    for (const address of ['/version', '/version?doc=gone', '/share', '/share?doc=gone']) {
      await page.go('/dashboard');
      await page.go(address);
      await chosen();
    }
  });

  member('My documents: Recent holds what was changed in the last two days', async (page) => {
    const old = await page.seed('From last week');
    await page.seed('From today');
    await page.run((id) => window.parts('storage/db').db.documents.update(id, { updatedAt: Date.now() - 3 * 24 * 60 * 60 * 1000 }), old);
    await page.go('/documents');
    await page.sees('From last week');
    await page.click('.docs-tab:nth-of-type(2)');
    await page.loses('From last week');
    await page.sees('From today');
  });

  member('Storage is measured when the page opens, and again with Refresh', async (page) => {
    await page.go('/storage');
    const button = '.stor-refresh-btn';
    await page.waitFor((where) => document.querySelector(where)?.innerText.trim() === 'Refresh', button);
    const words = await page.run(async (where) => {
      const node = document.querySelector(where);
      const seen = [];
      const watch = new MutationObserver(() => seen.push(node.innerText.trim()));
      watch.observe(node, { childList: true, subtree: true, characterData: true });
      node.click();
      for (let i = 0; i < 300 && seen.at(-1) !== 'Refresh'; i += 1) await new Promise((done) => { setTimeout(done, 20); });
      return seen;
    }, button);
    assert.deepEqual([words[0], words.at(-1)], ['Refreshing…', 'Refresh']);
  });

  member('a finding that was ignored is back when the document is opened again', async (page) => {
    const id = await page.seed('A', '<p>The the same word.</p>', { type: 'Other' });
    const other = await page.seed('B', '<p>One , two.</p>', { type: 'Other' });
    const panel = (words, there) => page.waitFor((text, wanted) => Boolean(document.querySelector('.editor-issues')?.innerText.includes(text)) === wanted, words, there);
    await page.edit(id);
    await panel('Repeated word', true);
    await page.run(() => [...document.querySelectorAll('.editor-issues > *')].find((node) => node.innerText.includes('Repeated word')).querySelector('.action-ignore').click());
    await panel('Repeated word', false);
    await page.choose('.editor-document-select select', other);
    await panel('Space before', true);
    await page.choose('.editor-document-select select', id);
    await panel('Repeated word', true);
  });

  member('the findings are those of the text on the page, also when it takes long to open or was changed elsewhere', async (page) => {
    const first = await page.seed('A', '<p>The the same word.</p>', { type: 'Other' });
    const slow = await page.seed('B', '<p>One , two.</p>', { type: 'Other' });
    const panel = (words, there) => page.waitFor((text, wanted) => Boolean(document.querySelector('.editor-issues')?.innerText.includes(text)) === wanted, words, there);
    await page.edit(first);
    await panel('Repeated word', true);
    await page.run((late) => {
      const { documents } = window.parts('storage/db').db;
      const get = documents.get.bind(documents);
      documents.get = async (id) => { if (id === late) await new Promise((done) => { setTimeout(done, 1000); }); return get(id); };
    }, slow);
    await page.choose('.editor-document-select select', slow);
    await panel('Space before', true);
    await panel('Repeated word', false);
    // Another tab stores a newer text of it.
    await page.run(async (id) => {
      const { updateDocument } = window.parts('storage/documents');
      await updateDocument(id, { content: '<p>Now it says so so.</p>', wordCount: 5 });
      new BroadcastChannel('documend-documents').postMessage({ type: 'saved', docId: id });
    }, slow);
    await panel('Repeated word', true);
    await panel('Space before', false);
  });
});
