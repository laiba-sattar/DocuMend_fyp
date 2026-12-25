/**
 * browser.mjs — runs DocuMend in the Chrome or Edge on this computer, out of
 * sight, and uses it the way a person does: real clicks, real typing.
 *
 *   const app = await startApp();
 *   const page = await app.person();      // a browser of their own, nothing stored in it
 *   await page.open('/signup');
 *   await page.click('Create account');
 *
 * It talks to the browser through its debugging port, which Node can do by
 * itself, so there is no test library to install. Set CHROME_PATH when the
 * browser is somewhere unusual.
 *
 * The app is the production build, the same thing that goes live, with one
 * line more: `parts('storage/documents')` gives a page the app's own modules.
 * It is built again only when the code has changed. The API is the real one
 * over a database in memory (server.mjs), and every address outside this
 * computer is blocked.
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { freePort, startApi } from './server.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PATIENCE = 15000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/** Asks `question` until it has an answer. */
async function until(question, what, patience = PATIENCE) {
  const end = Date.now() + patience;
  for (;;) {
    const answer = await question();
    if (answer) return answer;
    if (Date.now() > end) throw new Error(`Waited ${patience / 1000} seconds for ${what}`);
    await pause(50);
  }
}

/* ---------------------------------------------------------------------------
   The browser
   ------------------------------------------------------------------------- */

async function launch() {
  const program = BROWSERS.find((file) => file && existsSync(file));
  if (!program) throw new Error('No Chrome or Edge was found. Set CHROME_PATH to one.');
  const folder = await mkdtemp(path.join(tmpdir(), 'documend-browser-'));
  const child = spawn(program, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${folder}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    // A computer with a mouse, also on GitHub, where there is none. The numbers are Chrome's own names for it.
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    // Two tests talk to each other directly (WebRTC), which needs the computer's own address instead of a hidden one.
    '--disable-features=Translate,WebRtcHideLocalIpsWithMdns',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.on('data', (text) => { said = (said + text).slice(-2000); });

  const portFile = path.join(folder, 'DevToolsActivePort');
  const [port, address] = (await until(
    async () => {
      if (child.exitCode !== null || child.signalCode) throw new Error('The browser stopped while it was starting');
      const text = await readFile(portFile, 'utf8').catch(() => '');
      return text.includes('/') && text;
    },
    'the browser to start',
    60000, // on GitHub it starts for the first time, while the site is being built
  ).catch((error) => { throw new Error(`${error.message}. It said:\n${said}`); })).split('\n');

  const socket = new WebSocket(`ws://127.0.0.1:${port}${address.trim()}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const waiting = new Map();
  const listeners = new Map(); // session id -> what hears its events
  let last = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data);
    if (!id) { listeners.get(sessionId)?.(method, params); return; }
    const { resolve, reject } = waiting.get(id) ?? {};
    if (!resolve) return;
    waiting.delete(id);
    if (error) reject(new Error(error.message)); else resolve(result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    last += 1;
    const tooLong = setTimeout(() => reject(new Error(`The browser did not answer ${method} in 60 seconds`)), 60000);
    tooLong.unref();
    waiting.set(last, { resolve: (value) => { clearTimeout(tooLong); resolve(value); }, reject: (error) => { clearTimeout(tooLong); reject(error); } });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });

  return {
    send,
    listeners,
    folder,
    async close() {
      const gone = new Promise((resolve) => { child.once('exit', resolve); });
      await send('Browser.close').catch(() => child.kill());
      await gone;
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    },
  };
}

/* ---------------------------------------------------------------------------
   One page
   ------------------------------------------------------------------------- */

const KEYS = {
  Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { code: 'Tab', windowsVirtualKeyCode: 9 },
  Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
  Backspace: { code: 'Backspace', windowsVirtualKeyCode: 8 },
  Delete: { code: 'Delete', windowsVirtualKeyCode: 46 },
  Home: { code: 'Home', windowsVirtualKeyCode: 36 },
  End: { code: 'End', windowsVirtualKeyCode: 35 },
  ' ': { code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
};
const MODIFIERS = { Alt: 1, Control: 2, Shift: 8 };

/** Runs in the page: what a click on `target` (a selector, or words) would land on. */
function locate(target, nth) {
  const shown = (node) => {
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden' && !node.closest('[inert]');
  };
  let found;
  if (/^[.#[]/.test(target)) {
    found = [...document.querySelectorAll(target)].filter(shown);
  } else {
    const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const wanted = clean(target);
    const usable = [...document.querySelectorAll('button, a, label, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], input, select')].filter(shown);
    const names = (node) => [node.innerText, node.getAttribute('aria-label'), node.title, node.placeholder].map(clean);
    found = usable.filter((node) => names(node).includes(wanted));
    if (!found.length) found = usable.filter((node) => names(node).some((name) => name.startsWith(wanted)));
    if (!found.length) found = usable.filter((node) => names(node).some((name) => name.includes(wanted)));
  }
  const node = found[nth];
  if (!node || node.disabled) return null;
  const moving = ({ playState, effect }) => playState === 'running' && effect.getComputedTiming().iterations !== Infinity && effect.target?.contains(node);
  if (document.getAnimations().some(moving)) return null; // still sliding in: a click would miss it
  node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  if (node.closest('.reveal:not(.is-visible)')) return null; // scrolled to, but the front page has not slid it in yet
  const box = node.getBoundingClientRect();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const top = document.elementFromPoint(x, y);
  if (!top || !(node.contains(top) || top.contains(node) || top.closest('label')?.control === node)) return null; // something covers it
  return { x, y };
}

async function openPage(browser, home, api, { installed = false, context = null } = {}) {
  const browserContextId = context ?? (await browser.send('Target.createBrowserContext')).browserContextId;
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const downloads = await mkdtemp(path.join(browser.folder, 'files-'));

  const requests = []; // { method, url, body }
  const errors = []; // what the page's own code complained about
  const questions = []; // “Leave site?”, the only question the browser itself may ask
  const visitors = []; // the made-up sites of standIn()
  const page = {
    requests, errors, questions,

    /** Waits for a question of the app (components/ask.js) like `pattern` and answers it: true, false, or the word to type first. */
    async asked(pattern, answer = true) {
      const question = () => page.run(() => document.querySelector('.ask-dialog[open]')?.innerText.replace(/\s+/g, ' ') ?? '');
      await until(async () => pattern.test(await question()), `the question ${pattern}`);
      if (typeof answer === 'string') await page.fill('#ask-word', answer);
      await page.click(answer ? '.ask-dialog [type=submit]' : '.ask-dialog [type=button]');
      await until(async () => !pattern.test(await question()), `an end to the question ${pattern}`);
    },
    /** Saves a document through the app's own storage and gives its id. Quicker than typing it. */
    seed: (title, html = '', more = {}) => page.run(async (name, content, rest) => {
      const { createDocument, updateDocument } = window.parts('storage/documents');
      const { wordsInHtml } = window.parts('storage/html');
      const { id } = await createDocument({ title: name, type: 'Thesis', ...rest });
      if (content) await updateDocument(id, { content, wordCount: wordsInHtml(content) });
      return id;
    }, title, html, more),
    /** Opens a document in the editor and waits until it can be written in. */
    async edit(id) {
      await page.go(`/editor?doc=${id}`);
      await page.waitFor((doc) => document.querySelector('.editor-document-select select')?.value === doc && document.querySelector('.ProseMirror[contenteditable="true"]'), id);
      if (await page.run(() => document.querySelector('.editor-workspace').classList.contains('review-hidden'))) await page.click('Show contradictions, gaps and other checks');
    },
    /** Opens an address of the app and waits until React has drawn it. The file of a page may take a moment: see src/components/laterPage.jsx. */
    async open(address) {
      await send('Page.navigate', { url: home + address });
      await page.waitFor((expected) => location.href.startsWith(expected) && document.querySelector('#root')?.childElementCount && !document.querySelector('.account-gate-late'), home);
    },
    async reload() {
      await page.run(() => { window.beforeReload = true; });
      await send('Page.reload');
      await page.waitFor(() => !window.beforeReload && document.querySelector('#root')?.childElementCount && !document.querySelector('.account-gate-late'));
    },
    /** Moves inside the app without loading it again, as a link does. */
    async go(address) {
      await page.run((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); return new Promise((done) => { setTimeout(done); }); }, address);
      await page.waitFor(() => !document.querySelector('.account-gate-late'));
    },

    /** Runs a function in the page. What it returns must fit in JSON. */
    async run(work, ...values) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression: `(${work})(...${JSON.stringify(values)})`, awaitPromise: true, returnByValue: true, userGesture: true,
      });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    /** Waits until a function in the page has an answer that is not empty. */
    waitFor: (work, ...values) => until(
      () => page.run(`async (...values) => Boolean(await (${work})(...values))`, ...values).catch((error) => { if (/context|navigat/i.test(error.message)) return false; throw error; }),
      String(work).replace(/\s+/g, ' ').slice(0, 160) + (values.length ? ` with ${JSON.stringify(values)}` : ''),
    ),
    /** Waits for words on the screen. */
    sees: (words) => page.waitFor((text) => document.body.innerText.replace(/\s+/g, ' ').toLowerCase().includes(text.toLowerCase()), words),
    loses: (words) => page.waitFor((text) => !document.body.innerText.replace(/\s+/g, ' ').toLowerCase().includes(text.toLowerCase()), words),
    at: (address) => page.waitFor((text) => location.pathname === text && !document.querySelector('.account-gate-late'), address),

    async click(target, { nth = 0, times = 1 } = {}) {
      let before = null;
      // Clicked once it stands still, because the page around it may be changing.
      const spot = await until(async () => {
        const now = await page.run(locate, target, nth);
        const still = now && before && Math.abs(now.x - before.x) < 1 && Math.abs(now.y - before.y) < 1;
        before = now;
        return still && now;
      }, `something to click: “${target}”`).catch(async (error) => {
        const there = await page.run(() => `${location.pathname}: ${[...document.querySelectorAll('button, a')].map((node) => node.innerText || node.ariaLabel).filter(Boolean).join(' | ').slice(0, 900)}`);
        throw new Error(`${error.message}. On ${there}`);
      });
      const mouse = (type, clickCount) => send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount });
      await mouse('mouseMoved', 0);
      for (let count = 1; count <= times; count += 1) {
        await mouse('mousePressed', count);
        await mouse('mouseReleased', count);
      }
    },
    /** Types into whatever has the cursor. */
    type: (text) => send('Input.insertText', { text }),
    /** 'Enter', 'Control+b', 'Control+Shift+z' … */
    async press(keys, times = 1) {
      const parts = keys.split('+');
      const key = parts.pop();
      const modifiers = parts.reduce((sum, name) => sum + MODIFIERS[name], 0);
      const known = KEYS[key] ?? { code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), text: modifiers & 3 ? undefined : key };
      for (let count = 0; count < times; count += 1) {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers, ...known });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers, code: known.code, windowsVirtualKeyCode: known.windowsVirtualKeyCode });
      }
    },
    /** Selects words in the editor, as dragging over them does. */
    select: (words) => page.waitFor(async (wanted) => {
      // After a menu or a field the editor takes the cursor back one frame later, with the old selection.
      await new Promise((resolve) => { requestAnimationFrame(resolve); });
      const walker = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf(wanted);
        if (at < 0) continue;
        document.querySelector('.ProseMirror').focus();
        getSelection().setBaseAndExtent(walker.currentNode, at, walker.currentNode, at + wanted.length);
        await new Promise((resolve) => { setTimeout(resolve, 60); }); // the editor hears of it a moment later
        const { doc, selection } = document.querySelector('.ProseMirror').editor.state;
        if (doc.textBetween(selection.from, selection.to) === wanted) return true;
        getSelection().collapse(walker.currentNode, 0); // the same words chosen again are no news to it: from another place, once more
        return false;
      }
      return false;
    }, words),
    /** The text of the page in the editor, one line per paragraph. */
    text: () => page.run(() => [...document.querySelector('.ProseMirror').children].map((node) => node.innerText).join('\n')),
    /** Replaces what is in a field. */
    async fill(target, text) {
      await page.click(target);
      await page.press('Control+a');
      await page.press('Delete');
      await page.type(text);
    },
    /** Picks an option of a <select> by its value or its words. */
    choose: (selector, option) => page.waitFor((where, wanted) => {
      const list = document.querySelector(where);
      const found = [...list?.options ?? []].find((item) => item.value === wanted || item.text === wanted);
      if (!found) return false;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(list, found.value);
      list.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, selector, option),
    /** Gives a file to a file field, as if it had been picked. */
    async attach(selector, files) {
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await send('DOM.setFileInputFiles', { nodeId, files: [].concat(files) });
    },
    /** Drops a file on something, as dragging it from the desktop does. */
    drop: (selector, name, content, type = '') => page.waitFor((where, title, bytes, kind) => {
      const target = document.querySelector(where);
      if (!target) return false;
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))], title, { type: kind }));
      const { x, y, width, height } = target.getBoundingClientRect();
      for (const event of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(event, { dataTransfer, bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2 }));
      return true;
    }, selector, name, Buffer.from(content).toString('base64'), type),
    /**
     * Plays the part of another site, such as `https://api.crossref.org/*`:
     * `answer({ method, url, body, headers })` gives what it says, as JSON or as
     * { status, json }, or a promise of it, for a slow site. Without an answer the site cannot be reached.
     */
    async standIn(sites, answer) {
      visitors.push(answer);
      await send('Fetch.enable', { patterns: [].concat(sites).map((urlPattern) => ({ urlPattern })) });
    },
    /** Waits for a file to be saved and gives its bytes. */
    async download(name) {
      await until(async () => (await readdir(downloads)).includes(name), `the file ${name}`);
      const file = path.join(downloads, name);
      const bytes = await readFile(file);
      await rm(file);
      return bytes;
    },

    /** No connection at all, as on a train. */
    offline: (off) => send('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
    /** Cuts the connection to the API only, as when its server is down. */
    cutOff: (cut) => send('Network.setBlockedURLs', { urls: cut ? [`${api}/*`] : [] }),
    // Addresses that cannot be loaded from now on, with * for anything. Without any, everything loads again.
    block: (...addresses) => send('Network.setBlockedURLs', { urls: addresses }),
    resize: (width, height = 900) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 }),
    /** Saves what the page looks like: for finding out why a test fails. */
    async picture(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(file, Buffer.from(data, 'base64'));
    },
    /** A command of the browser itself, for what has no word here. */
    command: send,
    /** A second tab of this same browser: the same stored documents and sign-in. */
    tab: () => openPage(browser, home, api, { installed, context: browserContextId }),
    /** Lets the page read and write the clipboard, as a person does by allowing it once. */
    allowClipboard: () => browser.send('Browser.grantPermissions', { origin: new URL(home).origin, browserContextId, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }),
    async close() {
      await send('Page.navigate', { url: 'about:blank' }); // answers “Leave site?” first; left open, it would hold up every other page
      if (context) await browser.send('Target.closeTarget', { targetId });
      else await browser.send('Target.disposeBrowserContext', { browserContextId });
    },
  };

  browser.listeners.set(sessionId, async (method, params) => {
    if (method === 'Network.requestWillBeSent') {
      const { request } = params;
      const body = request.postDataEntries?.map(({ bytes }) => Buffer.from(bytes ?? '', 'base64').toString('latin1')).join('') ?? request.postData ?? '';
      requests.push({ method: request.method, url: request.url, body });
    }
    if (method === 'Fetch.requestPaused') {
      const { requestId, request } = params;
      const said = request.method === 'OPTIONS' ? {} : await visitors.map((answer) => answer({ method: request.method, url: request.url, body: request.postData ?? '', headers: request.headers })).find(Boolean);
      if (!said) send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
      else {
        send('Fetch.fulfillRequest', {
          requestId,
          responseCode: said.status ?? 200,
          responseHeaders: Object.entries({ 'access-control-allow-origin': '*', 'access-control-allow-headers': request.headers['Access-Control-Request-Headers'] ?? '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' }).map(([name, value]) => ({ name, value })),
          body: Buffer.from(JSON.stringify(said.json ?? (said.status ? {} : said))).toString('base64'),
        });
      }
    }
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      errors.push(params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
    if (method === 'Page.javascriptDialogOpening') {
      if (params.type === 'beforeunload') questions.push(params.message);
      else errors.push(`The browser's own ${params.type}(): ${params.message}`);
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  });
  await Promise.all(['Page', 'Runtime', 'Network', 'DOM'].map((part) => send(`${part}.enable`)));
  await Promise.all([
    send('Emulation.setFocusEmulationEnabled', { enabled: true }),
    // Without this, every page of every test would store the whole app for offline use.
    !installed && send('Page.addScriptToEvaluateOnNewDocument', { source: 'ServiceWorkerContainer.prototype.register = () => new Promise(() => {});' }),
    page.resize(1440),
    browser.send('Browser.setDownloadBehavior', { behavior: 'allow', browserContextId, downloadPath: downloads }),
  ]);
  return page;
}

/* ---------------------------------------------------------------------------
   Everything together
   ------------------------------------------------------------------------- */

/** The newest change in the files the app is built from. */
const newest = (file) => {
  const about = statSync(file);
  return about.isDirectory() ? Math.max(0, ...readdirSync(file).map((name) => newest(path.join(file, name)))) : about.mtimeMs;
};
const isFree = (port) => new Promise((resolve) => {
  const probe = createServer().once('error', () => resolve(false)).once('listening', () => probe.close(() => resolve(true)));
  probe.listen(port, '127.0.0.1');
});

/** Builds the app, or takes the last build when nothing has changed since. Its API address and `env` are part of the build. */
async function buildApp(name, env) {
  const outDir = path.join(tmpdir(), `documend-tests-${name}`);
  const note = path.join(outDir, 'built.json');
  const version = Math.max(...['src', 'public', 'index.html', 'vite.config.js', 'package-lock.json', 'scripts/test-kit/browser.mjs'].map((file) => newest(path.join(ROOT, file))));
  const last = JSON.parse(await readFile(note, 'utf8').catch(() => '{}'));
  if (last.version === version && await isFree(last.apiPort)) return last;

  const apiPort = await freePort();
  Object.assign(process.env, env, { VITE_API_URL: `http://localhost:${apiPort}` });
  await build({
    root: ROOT,
    logLevel: 'error',
    build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 1e6 },
    plugins: [{
      name: 'documend-tests',
      enforce: 'pre',
      transform: (code, id) => (id.replaceAll('\\', '/').endsWith('/src/main.jsx')
        ? `${code}\nconst all = import.meta.glob('/src/{storage,plans,settings,sync,share}/*.js', { eager: true });\nwindow.parts = (name) => all[\`/src/\${name}.js\`];`
        : null),
    }],
  });
  const made = { version, apiPort, outDir };
  await writeFile(note, JSON.stringify(made));
  return made;
}

export async function startApp(name, env = {}) {
  const [{ apiPort, outDir }, port, browser] = await Promise.all([buildApp(name, env), freePort(), launch()]);
  const home = `http://localhost:${port}`;
  const [api, site] = await Promise.all([
    startApi({ origin: home, port: apiPort }),
    preview({ root: ROOT, logLevel: 'error', build: { outDir }, preview: { port, strictPort: true } }),
  ]);

  let members = 0;
  // Each account comes from an address of its own, as people do. The server counts what one address does.
  const ask = (path, body) => fetch(api.url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${members >> 8}.${members & 255}` }, body: JSON.stringify(body) });

  return {
    home,
    api,
    outDir, // the built site, as it goes live
    /**
     * A kind of test that begins with a page of its own: `app.test('member')` or
     * `app.test('person')`. A test that fails leaves screenshots in PICTURES, when that is a folder.
     */
    test(start) {
      return (name, work, options) => test(name, { timeout: 120000, ...options }, async (t) => {
        const pages = []; // also the other people in the story
        const open = async (kind, ...about) => { pages.push(await this[kind](...about)); return pages.at(-1); };
        try {
          await work(await open(start), open, t);
        } catch (error) {
          const folder = process.env.PICTURES;
          if (folder) await Promise.all(pages.map((page, nth) => page.picture(path.join(folder, `${name.replace(/\W+/g, ' ').slice(0, 60)} ${nth + 1}.png`)).catch(() => {})));
          throw error;
        } finally {
          for (const page of pages) await page.close();
        }
      });
    },
    /** A file on disk, to be picked in a file field. */
    async makeFile(name, content) {
      const file = path.join(await mkdtemp(path.join(browser.folder, 'made-')), name);
      await writeFile(file, content);
      return file;
    },
    /** A new account, signed in, with the dashboard open. */
    async member(name = 'Sample Writer') {
      members += 1;
      const account = { email: `member${members}@example.test`, name, password: 'a made-up password' };
      await ask('/auth/signup', account);
      const page = await this.person();
      await this.signIn(page, account);
      return page;
    },
    async signIn(page, account) {
      page.account = account;
      const { refreshToken } = await (await ask('/auth/login', account)).json();
      await page.open('/login');
      await page.run((token) => { localStorage.setItem('documend.refreshToken', token); history.replaceState({}, '', '/dashboard'); }, refreshToken);
      await page.reload();
      await page.sees('Documents finished');
    },
    /** A browser nobody has used before. */
    async person(options) {
      return openPage(browser, home, api.url, options);
    },
    async close() {
      await browser.close();
      site.httpServer.closeAllConnections();
      await site.close();
    },
  };
}
