/**
 * What somebody with bad intentions would try: guessing passwords and codes,
 * taking over an account, filling the database, sending the server nonsense,
 * and running code in the pages. The API is the real one over a database in
 * memory (scripts/test-kit), so nothing here ever touches the live server.
 * Run with `npm run test:security`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeSigner } from './test-kit/certificate.mjs';
import { FIREBASE_PROJECT, startApi } from './test-kit/server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const { url, port, database } = await startApi({ origin: 'http://localhost:5173' });

const PASS = 'a made-up password';
const base64 = (size) => randomBytes(size).toString('base64');
const meta = (more) => ({ title: 'Chapter one', type: 'Thesis', category: 'Academic', wordCount: 1200, pages: 3, deviceUpdatedAt: new Date().toISOString(), ...more });
const vault = () => ({ passSalt: base64(16), passIv: base64(12), wrappedByPass: base64(48), recSalt: base64(16), recIv: base64(12), wrappedByRecovery: base64(48) });

/** `from` is the visitor's address, as Azure's front end writes it down for the server. */
async function call(method, path, { body, token, headers, raw, from } = {}) {
  const response = await fetch(url + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(from ? { 'x-forwarded-for': `${from}:50123` } : {}),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers };
}

let made = 0;
/** An address no other test uses. */
const place = () => { made += 1; return `10.${made >> 16}.${(made >> 8) & 255}.${made & 255}`; };
async function person(more) {
  const from = place();
  const email = `target${made}@example.test`;
  const { data } = await call('POST', '/auth/signup', { from, body: { email, name: 'Sample Writer', password: PASS, ...more } });
  return { ...data, id: data.user.id, email, from, token: data.accessToken };
}
const login = (email, password, from) => call('POST', '/auth/login', { from, body: { email, password } });
/** What the server says to `times` wrong passwords. */
async function guess(email, times, from) {
  const answers = [];
  for (let i = 0; i < times; i += 1) answers.push((await login(email, `wrong password ${i}`, from)).status);
  return answers;
}

/* ---- Guessing a password ---- */

test('ten wrong passwords for one account, and that visitor has to wait; nobody else does', async () => {
  const me = await person();
  const other = await person();
  const thief = place();
  assert.deepEqual(await guess(me.email, 10, thief), Array(10).fill(401));
  const stopped = await login(me.email, 'wrong password 11', thief);
  assert.deepEqual([stopped.status, stopped.data.error], [429, 'slow_down']);
  assert.ok(Number(stopped.headers.get('retry-after')) > 0);
  assert.match(stopped.data.message, /minutes/);
  assert.equal((await login(me.email.toUpperCase(), PASS, thief)).status, 429, 'also the right one, or guessing could go on');
  assert.equal((await login(me.email, PASS, me.from)).status, 200, 'the owner is not locked out by it');
  assert.equal((await login(other.email, PASS, thief)).status, 200, 'and somebody beside the visitor can sign in');
});

test('signing in the right way is never counted', async () => {
  const me = await person();
  for (let i = 0; i < 9; i += 1) await login(me.email, 'wrong password', me.from);
  for (let i = 0; i < 25; i += 1) assert.equal((await login(me.email, PASS, me.from)).status, 200);
  assert.deepEqual(await guess(me.email, 9, me.from), Array(9).fill(401), 'the right password begins the count again');
});

test('one password tried on account after account is stopped too', async () => {
  const thief = place();
  const answers = [];
  for (let i = 0; i < 101; i += 1) answers.push((await login(`somebody${i}@example.test`, 'password123', thief)).status);
  assert.deepEqual([answers[99], answers[100]], [401, 429]);
});

test('a visitor cannot make up an address to begin again', async () => {
  const me = await person();
  const thief = place();
  const pretending = (i, last) => call('POST', '/auth/login', {
    body: { email: me.email, password: `wrong ${i}` }, headers: { 'x-forwarded-for': `203.0.113.${i}, ${last}:${40000 + i}` },
  });
  for (let i = 0; i < 10; i += 1) await pretending(i, thief);
  assert.equal((await pretending(11, thief)).status, 429, 'only what the front end added counts, without its port');

  // Anywhere but on Azure there is no front end, so the whole header is made up.
  const site = process.env.WEBSITE_SITE_NAME;
  delete process.env.WEBSITE_SITE_NAME;
  try {
    const victim = `${place()}@example.test`;
    for (let i = 0; i < 10; i += 1) await login(victim, 'wrong password', place());
    assert.equal((await login(victim, 'wrong password', place())).status, 429);
  } finally {
    if (site !== undefined) process.env.WEBSITE_SITE_NAME = site;
  }
});

test('the old password cannot be guessed from a session that was left open', async () => {
  const me = await person();
  const change = (currentPassword) => call('POST', '/auth/password', { token: me.token, from: place(), body: { currentPassword, newPassword: 'another password' } });
  for (let i = 0; i < 10; i += 1) assert.equal((await change(`wrong ${i}`)).status, 401);
  assert.equal((await change(PASS)).status, 429);
  assert.equal((await login(me.email, PASS, me.from)).status, 200, 'nothing was changed');
});

test('one visitor cannot make accounts without end', async () => {
  const from = place();
  const statuses = [];
  for (let i = 0; i < 61; i += 1) statuses.push((await call('POST', '/auth/signup', { from, body: { email: `many${i}@example.test`, name: 'Many', password: PASS } })).status);
  assert.deepEqual([statuses[0], statuses[59], statuses[60]], [201, 201, 429]);
  assert.equal((await call('POST', '/auth/signup', { from: place(), body: { email: 'neighbour@example.test', name: 'Next', password: PASS } })).status, 201);
});

test('an address without an account takes as long to refuse as a wrong password', async () => {
  const me = await person();
  const time = async (email) => {
    const took = [];
    for (let i = 0; i < 9; i += 1) {
      const start = performance.now();
      await login(email, 'wrong password', place());
      took.push(performance.now() - start);
    }
    return took.sort((a, b) => a - b)[4];
  };
  const [known, unknown] = [await time(me.email), await time('nobody-here@example.test')];
  assert.ok(unknown > known / 2, `known ${known.toFixed(1)} ms, unknown ${unknown.toFixed(1)} ms`);
});

/* ---- Taking over an account ---- */

const google = makeSigner('key-1');
const realFetch = globalThis.fetch;
globalThis.fetch = (address, options) => (String(address).startsWith('https://www.googleapis.com/')
  ? Promise.resolve(new Response(JSON.stringify({ [google.kid]: google.certificate })))
  : realFetch(address, options));
const provenBy = (email, uid = `uid-${email}`) => {
  const now = Math.floor(Date.now() / 1000);
  return call('POST', '/auth/firebase', { body: { idToken: google.token({
    iss: `https://securetoken.google.com/${FIREBASE_PROJECT}`, aud: FIREBASE_PROJECT, iat: now - 5, exp: now + 3600,
    sub: uid, email, email_verified: true, firebase: { sign_in_provider: 'password' },
  }) } });
};

test('an account somebody made with your address is yours alone once you prove the address', async () => {
  const thief = await person(); // signed up with an address that is not theirs: nothing checks that
  const owner = await provenBy(thief.email);
  assert.equal(owner.status, 200);
  assert.equal((await login(thief.email, PASS, thief.from)).status, 409, 'the password somebody else chose is gone');
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: thief.refreshToken } })).status, 401, 'and so is their session');
  // Within the quarter of an hour an access token lasts, they could otherwise choose a new password.
  assert.equal((await call('POST', '/auth/password', { token: thief.token, body: { newPassword: PASS } })).status, 401, 'at once');
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: owner.data.refreshToken } })).status, 200);
});

test('an address that was proved before keeps its password when it signs in with a link', async () => {
  const { data } = await provenBy('proved@example.test');
  await call('POST', '/auth/password', { token: data.accessToken, body: { newPassword: PASS } });
  assert.equal((await provenBy('proved@example.test')).data.user.hasPassword, true);
  assert.equal((await login('proved@example.test', PASS, place())).status, 200);
});

test('a forgotten password: the link from the email is enough to choose a new one', async () => {
  const { data: first } = await provenBy('forgot@example.test');
  await call('POST', '/auth/password', { token: first.accessToken, body: { newPassword: PASS } });

  const { data } = await provenBy('forgot@example.test');
  const change = await call('POST', '/auth/password', { token: data.accessToken, body: { newPassword: 'the new password', refreshToken: data.refreshToken } });
  assert.equal(change.status, 200, change.data.message);
  assert.equal((await login('forgot@example.test', PASS, place())).status, 401, 'the old one is gone');
  assert.equal((await login('forgot@example.test', 'the new password', place())).status, 200);
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } })).status, 401, 'other devices are signed out');

  // Only the sign-in itself proves it. The same session later on does not.
  const later = await call('POST', '/auth/refresh', { body: { refreshToken: data.refreshToken } });
  assert.equal((await call('POST', '/auth/password', { token: later.data.accessToken, body: { newPassword: 'a third password' } })).data.error, 'current_password_required');
});

test('a new password ends every other session, whatever else is sent along', async () => {
  for (const refreshToken of [5, {}, [], true, 'x', undefined]) {
    const me = await person();
    const { data: laptop } = await login(me.email, PASS, me.from);
    assert.equal((await call('POST', '/auth/password', { token: me.token, body: { currentPassword: PASS, newPassword: 'another password', refreshToken } })).status, 200);
    assert.equal((await login(me.email, 'another password', me.from)).status, 200);
    assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: laptop.refreshToken } })).status, 401);
    assert.equal((await call('GET', '/auth/me', { token: laptop.accessToken })).status, 401);
    assert.equal((await call('GET', '/auth/me', { token: me.token })).status, 200, 'this device stays');
  }
});

test('signing out ends the access token too, not only the session behind it', async () => {
  const [me, other] = [await person(), await person()];
  await call('POST', '/auth/logout', { body: { refreshToken: me.refreshToken } });
  assert.equal((await call('GET', '/documents', { token: me.token })).status, 401);
  const { data: laptop } = await login(other.email, PASS, other.from);
  await call('POST', '/auth/logout-all', { token: other.token });
  for (const token of [other.token, laptop.accessToken]) assert.equal((await call('GET', '/documents', { token })).status, 401);
});

test('a token that was made up, changed, or signed by somebody else opens nothing', async () => {
  const me = await person();
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const sign = (head, claims, secret) => {
    const text = `${encode(head)}.${encode(claims)}`;
    return `${text}.${secret ? createHmac('sha256', secret).update(text).digest('base64url') : ''}`;
  };
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: me.id, tier: 'BASIC', iat: now, exp: now + 900 };
  const [head, body, signature] = me.token.split('.');
  const wrong = {
    'without a signature': sign({ alg: 'none', typ: 'JWT' }, claims),
    'signed with another secret': sign({ alg: 'HS256', typ: 'JWT' }, claims, 'some other secret of a good length'),
    'for somebody else': [head, encode({ ...claims, sub: 'someone-else' }), signature].join('.'),
    'too old': sign({ alg: 'HS256', typ: 'JWT' }, { ...claims, iat: now - 5000, exp: now - 4000 }, process.env.JWT_SECRET),
    'cut short': `${head}.${body}`,
    'the other kind of token': me.refreshToken,
  };
  for (const [what, token] of Object.entries(wrong)) assert.equal((await call('GET', '/auth/me', { token })).status, 401, what);
  assert.equal((await call('GET', '/auth/me', { token: me.token })).status, 200);
});

/* ---- Reaching what belongs to somebody else ---- */

const routes = readdirSync(new URL('../api/src/routes', import.meta.url)).flatMap((name) => {
  const text = file(`api/src/routes/${name}`);
  return [...text.matchAll(/app\.(get|post|put|patch|delete)\((?:'([^']+)'|`\$\{path\}([^`]*)`|path\b)/g)]
    .map(([, method, address, rest]) => ({ method: method.toUpperCase(), path: address ?? `/shares/:id/comments${rest ?? ''}` }));
});
const filled = (path) => path.replace(/:\w+/g, 'some-id-that-is-not-there');

test('every address of the server needs an account, except the few that cannot', async () => {
  const OPEN = ['POST /auth/signup', 'POST /auth/login', 'POST /auth/refresh', 'POST /auth/logout', 'POST /auth/firebase', 'GET /signal/:room'];
  assert.ok(routes.length > 35, `only ${routes.length} were found`);
  for (const { method, path } of routes) {
    if (OPEN.includes(`${method} ${path}`)) continue;
    const { status } = await call(method, filled(path), { body: method === 'GET' ? undefined : {} });
    assert.equal(status, path.startsWith('/link') ? 404 : 401, `${method} ${path}`);
  }
});

test('nobody can give themselves a plan, an account id or a proved address', async () => {
  const me = await person({ tier: 'ENTERPRISE', id: 'chosen-id', emailVerified: true, role: 'admin' });
  assert.equal(me.user.tier, 'BASIC');
  assert.notEqual(me.id, 'chosen-id');
  await call('PATCH', '/auth/me', { token: me.token, body: { name: 'New Name', tier: 'PREMIUM', email: 'other@example.test' } });
  const row = database.rowsOf('User').find(({ id }) => id === me.id);
  assert.deepEqual([row.name, row.tier, row.email, row.emailVerified], ['New Name', 'BASIC', me.email, false]);

  const other = await person();
  await call('PUT', '/documents/handed-over', { token: me.token, body: meta({ userId: other.id, id: 'another-id', deletedAt: null }) });
  assert.deepEqual((await call('GET', '/documents', { token: other.token })).data.documents, []);
  assert.equal(database.rowsOf('DocumentMeta').find(({ id }) => id === 'handed-over').userId, me.id);
});

test('another account cannot see, change or delete a document or its encrypted copy', async () => {
  const [me, other] = [await person(), await person()];
  const copy = (who, method, headers) => call(method, '/documents/private/blob', { token: who.token, headers, raw: method === 'PUT' ? randomBytes(50) : undefined });
  const upload = { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': '0' };
  await call('PUT', '/documents/private', { token: me.token, body: meta() });
  assert.equal((await copy(me, 'PUT', upload)).status, 200);
  assert.equal((await copy(other, 'GET')).status, 404);
  assert.equal((await copy(other, 'PUT', { ...upload, 'x-expected-version': '1' })).status, 404);
  await copy(other, 'DELETE');
  assert.equal((await call('PUT', '/documents/private', { token: other.token, body: meta({ title: 'Taken' }) })).status, 403);
  assert.equal((await call('DELETE', '/documents/private', { token: other.token })).status, 404);
  assert.equal((await copy(me, 'GET')).status, 200, 'all of it is still there');
});

test('no answer ever holds a password hash, a salt or the hash of a token', async () => {
  const me = await person();
  const row = database.rowsOf('User').find(({ id }) => id === me.id);
  const secrets = [row.passwordHash, row.passwordSalt, ...database.rowsOf('Session').map(({ tokenHash }) => tokenHash)];
  await call('PUT', '/vault', { token: me.token, body: vault() });
  const answers = [me, await login(me.email, PASS, me.from), await call('GET', '/auth/me', { token: me.token }), await call('POST', '/auth/refresh', { body: { refreshToken: me.refreshToken } }),
    await call('GET', '/vault', { token: me.token }), await call('GET', '/documents', { token: me.token }), await call('PATCH', '/auth/me', { token: me.token, body: { name: 'Another' } })];
  const said = JSON.stringify(answers.map(({ data, user }) => data ?? user));
  for (const secret of secrets) assert.ok(!said.includes(secret));
  assert.ok(!/passwordHash|passwordSalt|tokenHash/.test(said));
});

/* ---- Nonsense, and too much of everything ---- */

const ODD = [null, true, -1, 1.5, 2 ** 31, 1e300, '', ' ', '\u0000', 'a\u0000b', 'x'.repeat(5000), '-000001-01-01T00:00:00Z', '+200000-01-01T00:00:00Z', [], ['a'], {}, { a: 1 }];

test('no body makes the server fail: it says what is wrong with it', async () => {
  const me = await person();
  const good = {
    'POST /auth/signup': { email: 'odd@example.test', name: 'Odd', password: PASS },
    'POST /auth/login': { email: me.email, password: PASS },
    'POST /auth/refresh': { refreshToken: 'x'.repeat(64) },
    'POST /auth/logout': { refreshToken: 'x'.repeat(64) },
    'POST /auth/firebase': { idToken: 'x'.repeat(64) },
    'PATCH /auth/me': { name: 'Odd' },
    'PUT /documents/:id': { ...meta(), folderId: 'root', sizeBytes: 5 },
    'PUT /vault': vault(),
    'POST /sharing/lookup': { email: 'someone@example.test' },
    'POST /auth/password': { newPassword: PASS, currentPassword: 'not it', refreshToken: 'x' },
  };
  const failed = [];
  for (const { method, path } of routes) {
    if (method === 'GET' || path === '/auth/logout-all' || (method === 'DELETE' && path === '/auth/me')) continue;
    const correct = good[`${method} ${path}`] ?? {};
    const bodies = ['text', 5, true, null, [], [1], {}, ...Object.keys(correct).flatMap((key) => ODD.map((odd) => ({ ...correct, [key]: odd })))];
    for (const body of bodies) {
      const { status } = await call(method, filled(path), { token: me.token, body, from: place() });
      if (status >= 500) failed.push(`${method} ${path} ${JSON.stringify(body).slice(0, 90)}`);
    }
  }
  assert.deepEqual(failed, []);
});

test('no address makes the server fail either', async () => {
  const me = await person();
  const failed = [];
  for (const { method, path } of routes) {
    if (!path.includes(':') || path.startsWith('/signal')) continue;
    for (const odd of ['%00', 'a%00b', '%ff', '..%2f..%2fetc', '%20', 'x'.repeat(3000), '%F0%9F%98%80', '%27%20OR%201=1--']) {
      const body = method === 'GET' ? undefined : meta();
      const { status } = await call(method, path.replace(/:\w+/g, odd), { token: me.token, body });
      if (status >= 500) failed.push(`${method} ${path} with ${odd.slice(0, 20)}: ${status}`);
    }
  }
  assert.deepEqual(failed, []);
});

test('a document in the list has a proper id, and sizes and dates that can be true', async () => {
  const me = await person();
  const put = async (id, more) => (await call('PUT', `/documents/${id}`, { token: me.token, body: meta(more) })).status;
  assert.equal(await put('a'.repeat(80)), 200);
  assert.equal(await put('a'.repeat(81)), 400);
  assert.equal(await put('has%20space'), 400);
  assert.equal(await put('sized', { sizeBytes: 2 ** 40 }), 400);
  assert.equal(await put('dated', { deviceUpdatedAt: '+100000-01-01T00:00:00Z' }), 400);
});

test('a name of only spaces is no name', async () => {
  assert.equal((await call('POST', '/auth/signup', { from: place(), body: { email: 'spaces@example.test', name: '     ', password: PASS } })).status, 400);
  const me = await person();
  assert.equal((await call('PATCH', '/auth/me', { token: me.token, body: { name: '    ' } })).status, 400);
  assert.equal((await call('PATCH', '/auth/me', { token: me.token, body: { name: '  Sana  ' } })).data.user.name, 'Sana');
});

test('an address longer than any real one is refused', async () => {
  const email = `${'a'.repeat(60)}@${`${'b'.repeat(60)}.`.repeat(5)}test`;
  assert.equal((await call('POST', '/auth/signup', { from: place(), body: { email, name: 'Long', password: PASS } })).status, 400);
});

test('one account cannot fill the database: a thousand documents, and 200 MB of encrypted copies', async () => {
  const me = await person();
  const row = (id) => ({ id, userId: me.id, title: 'x', deviceUpdatedAt: new Date() });
  await database.documentMeta.createMany({ data: Array.from({ length: 999 }, (_, i) => row(`full-${i}`)) });
  const put = (id) => call('PUT', `/documents/${id}`, { token: me.token, body: meta() });
  assert.equal((await put('the-last')).status, 200);
  const more = await put('one-too-many');
  assert.deepEqual([more.status, more.data.error], [403, 'too_many']);
  assert.equal((await put('full-3')).status, 200, 'the ones that are there can still change');
  await call('DELETE', '/documents/full-4', { token: me.token });
  assert.equal((await put('one-too-many')).status, 200, 'and a deleted one makes room');

  const save = (id, version, size = 1000) => call('PUT', `/documents/${id}/blob`, {
    token: me.token, raw: randomBytes(size), headers: { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': String(version) },
  });
  assert.equal((await save('full-1', 0)).status, 200);
  await database.documentBlob.createMany({ data: [{ docId: 'full-2', userId: me.id, version: 1, iv: base64(12), sizeBytes: 200 * 1024 * 1024 - 2000, bytes: Buffer.from('x') }] });
  const full = await save('full-3', 0, 5000);
  assert.deepEqual([full.status, full.data.error], [413, 'storage_full']);
  assert.equal((await save('full-1', 1)).status, 200, 'a copy that does not grow can still be saved');
});

test('deleting a document takes its encrypted copy along, also when only the list was told', async () => {
  const me = await person();
  await call('PUT', '/documents/going', { token: me.token, body: meta() });
  await call('PUT', '/documents/going/blob', { token: me.token, raw: randomBytes(100), headers: { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': '0' } });
  await call('DELETE', '/documents/going', { token: me.token });
  assert.equal(database.rowsOf('DocumentBlob').filter(({ docId }) => docId === 'going').length, 0);
  assert.equal((await call('GET', '/documents/going/blob', { token: me.token })).status, 404);
});

test('sessions that ended long ago are not kept', async () => {
  const me = await person();
  const session = { userId: me.id, expiresAt: new Date(Date.now() - 1000) };
  await database.session.createMany({ data: [{ ...session, tokenHash: 'old-1' }, { ...session, tokenHash: 'old-2', userAgent: 'An old browser' }] });
  await login(me.email, PASS, me.from);
  assert.deepEqual(database.rowsOf('Session').filter(({ userId, expiresAt }) => userId === me.id && expiresAt < new Date()), []);
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: me.refreshToken } })).status, 200, 'the others stay');
});

/* ---- Room codes ---- */

/** How a room answers: 'open', or the code it closes with. */
const knock = (room, { from = place(), query = '' } = {}) => new Promise((resolve) => {
  const socket = new WebSocket(`ws://localhost:${port}/signal/${room}${query}`, { headers: { 'x-forwarded-for': `${from}:1` } });
  socket.onclose = ({ code }) => resolve({ code });
  socket.onerror = () => resolve({ code: 'refused' });
  // The server closes at once when it says no.
  socket.onopen = () => setTimeout(() => { if (socket.readyState === WebSocket.OPEN) resolve({ code: 'open', close: () => socket.close() }); }, 60);
});

test('trying room codes one after another is stopped', async () => {
  const from = place();
  const codes = [];
  for (let i = 0; i < 31; i += 1) codes.push((await knock(`GUESS${i}`, { from, query: '?join=1' })).code);
  assert.deepEqual([codes[0], codes[29], codes[30]], [4002, 4002, 4004]);
  const host = await knock('REALROOM');
  assert.equal((await knock('REALROOM', { from, query: '?join=1' })).code, 4004, 'also for a code that is right');
  const guest = await knock('REALROOM', { query: '?join=1' });
  assert.equal(guest.code, 'open');
  guest.close();
  host.close?.();
});

test('one visitor cannot fill the server with rooms, or with names that are no code', async () => {
  const from = place();
  const rooms = [];
  for (let i = 0; i < 21; i += 1) rooms.push(await knock(`MANY${i}`, { from }));
  assert.deepEqual([rooms[19].code, rooms[20].code], ['open', 4004]);
  rooms.forEach((room) => room.close?.());
  assert.notEqual((await knock('x'.repeat(200))).code, 'open');
  assert.notEqual((await knock('has%20space')).code, 'open');
});

test('a room code comes from the safe source of chance, not from Math.random', async () => {
  const { generateRoomCode } = await import('../src/share/p2p.js');
  const random = Math.random;
  Math.random = () => 0;
  try {
    const codes = Array.from({ length: 200 }, () => generateRoomCode());
    assert.equal(new Set(codes).size, 200);
    for (const code of codes) assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/);
  } finally {
    Math.random = random;
  }
});

/* ---- What the browser is told ---- */

test('an answer of the server is not kept in a browser, guessed at, or put in a frame', async () => {
  const me = await person();
  for (const answer of [await call('GET', '/auth/me', { token: me.token }), await call('GET', '/documents', { token: me.token }), await login(me.email, PASS, me.from), await call('GET', '/not-here')]) {
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    assert.equal(answer.headers.get('x-content-type-options'), 'nosniff');
    assert.match(answer.headers.get('content-security-policy') ?? '', /default-src 'none'.*frame-ancestors 'none'/);
  }
});

test('the site tells the browser not to frame it, guess at files, or pass its addresses on', () => {
  const { headers } = JSON.parse(file('vercel.json'));
  const all = Object.fromEntries(headers.filter(({ source }) => source === '/(.*)').flatMap((entry) => entry.headers).map(({ key, value }) => [key.toLowerCase(), value]));
  assert.match(all['content-security-policy'] ?? '', /frame-ancestors 'none'/);
  assert.equal(all['x-frame-options'], 'DENY');
  assert.equal(all['x-content-type-options'], 'nosniff');
  assert.match(all['referrer-policy'] ?? '', /^(no-referrer|same-origin|strict-origin-when-cross-origin)$/);
  assert.match(all['permissions-policy'] ?? '', /camera=\(\).*geolocation=\(\).*microphone=\(\)/);
  assert.match(all['strict-transport-security'] ?? '', /max-age=\d{8}/);
});

test('the pages may only run the code of DocuMend itself', async () => {
  const { contentPolicy } = await import('../src/security/contentPolicy.js');
  const policy = Object.fromEntries(contentPolicy('https://api.example.test/').split('; ').map((rule) => [rule.split(' ')[0], rule.split(' ').slice(1)]));
  assert.deepEqual(policy['default-src'], ["'self'"]);
  assert.deepEqual(policy['object-src'], ["'none'"]);
  assert.deepEqual(policy['base-uri'], ["'self'"]);
  assert.deepEqual(policy['form-action'], ["'self'"]);
  for (const source of policy['script-src']) assert.doesNotMatch(source, /^\*|unsafe-inline|'unsafe-eval'|^https?:$|^data:|^blob:/);
  assert.ok(policy['connect-src'].includes('https://api.example.test'));
  assert.ok(policy['connect-src'].includes('wss://api.example.test'), 'room codes use a socket');
  for (const list of Object.values(policy)) assert.ok(!list.includes('*'));
});

test('no key, password or database address is written in the repository', { skip: !existsSync(`${ROOT}/.git`) && 'this is a copy without git' }, () => {
  const names = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).split('\0').filter(Boolean);
  assert.ok(names.length > 100);
  assert.deepEqual(names.filter((name) => /(^|\/)\.env(\.local|\.production)?$|\.(pem|key|p12)$|service-?account.*\.json$/i.test(name)), []);
  const found = [];
  for (const name of names) {
    if (/\.(png|jpe?g|svg|ico|woff2?|wasm|docx|pdf|lock)$|package-lock\.json$|wordlist/.test(name)) continue;
    const text = readFileSync(`${ROOT}/${name}`, 'utf8');
    for (const [what, pattern] of Object.entries({
      'a private key': /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----\s*[A-Za-z0-9+/]{40}/,
      'a database address with a password': /postgres(?:ql)?:\/\/[^\s:"'<$]+:(?!password|postgres|only-for|PASSWORD|\$|<|\.\.\.)[^\s@"']{8,}@(?!localhost|127\.)/,
      'a Google API key': /AIza[0-9A-Za-z_-]{35}/,
      'a GitHub token': /gh[pousr]_[0-9A-Za-z]{36}/,
      'a signing secret': /JWT_SECRET\s*[=:]\s*["']?(?!only-for|replace|change|your|<|\$|process)[0-9A-Za-z+/_-]{24,}/,
    })) if (pattern.test(text)) found.push(`${name}: ${what}`);
  }
  assert.deepEqual(found, []);
});
