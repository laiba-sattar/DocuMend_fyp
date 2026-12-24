/**
 * The API: the real server over a database in memory (scripts/test-kit).
 * Accounts, the document list, encrypted copies, sharing and room codes.
 * Run with `npm run test:api`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { makeSigner } from './test-kit/certificate.mjs';
import { FIREBASE_PROJECT, startApi } from './test-kit/server.mjs';

const ORIGIN = 'http://localhost:5173';
const { url, port, database } = await startApi({ origin: `${ORIGIN}, https://documend.example.test` });

const PASS = 'a made-up password';
let people = 0;

async function call(method, path, { body, token, headers, raw } = {}) {
  const response = await fetch(url + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data, headers: response.headers };
}

/** A new account, signed in. */
async function person(name = 'Sample Writer') {
  people += 1;
  const email = `writer${people}@example.test`;
  // From an address of its own, as people are. The server counts what one address does.
  const { data } = await call('POST', '/auth/signup', { body: { email, name, password: PASS }, headers: { 'x-forwarded-for': `10.8.${people >> 8}.${people & 255}` } });
  return { ...data, id: data.user.id, email, token: data.accessToken };
}

const base64 = (size) => randomBytes(size).toString('base64');
const meta = (more) => ({ title: 'Chapter one', type: 'Thesis', category: 'Academic', wordCount: 1200, pages: 3, deviceUpdatedAt: new Date().toISOString(), ...more });

/* ---- The server itself ---- */

test('health answers, and an unknown address gets a clear 404', async () => {
  assert.equal((await call('GET', '/health')).data.ok, true);
  const lost = await call('GET', '/nothing-here');
  assert.equal(lost.status, 404);
  assert.equal(lost.data.error, 'not_found');
});

test('only the addresses in CORS_ORIGIN may call the API from a browser', async () => {
  for (const [origin, allowed] of [[ORIGIN, true], ['https://documend.example.test', true], ['https://evil.example.test', false]]) {
    const { headers } = await call('GET', '/health', { headers: { origin } });
    assert.equal(headers.get('access-control-allow-origin') === origin, allowed, origin);
  }
});

test('a body that is not JSON is refused', async () => {
  assert.equal((await call('POST', '/auth/login', { raw: '{oops', headers: { 'content-type': 'application/json' } })).status, 400);
});

test('a server error never shows the server’s insides', async () => {
  const real = database.user.findUnique;
  database.user.findUnique = async () => { throw new Error('password column of table User'); };
  const failed = await call('POST', '/auth/login', { body: { email: 'a@example.test', password: 'x' } });
  database.user.findUnique = real;
  assert.equal(failed.status, 500);
  assert.equal(failed.data.message, 'Something went wrong on the server.');
});

test('every workspace route refuses a request without an account', async () => {
  const routes = ['GET /auth/me', 'PATCH /auth/me', 'DELETE /auth/me', 'POST /auth/logout-all', 'POST /auth/password', 'GET /documents',
    'PUT /documents/a', 'DELETE /documents/a', 'GET /vault', 'PUT /vault', 'GET /documents/a/blob', 'PUT /documents/a/blob',
    'DELETE /documents/a/blob', 'GET /sharing/key', 'POST /sharing/key', 'PATCH /sharing/key', 'POST /sharing/lookup', 'POST /shares',
    'GET /shares/mine', 'GET /shares/with-me', 'GET /shares/a', 'GET /shares/a/status', 'PUT /shares/a', 'POST /shares/a/rekey',
    'DELETE /shares/a', 'PUT /shares/a/people', 'PATCH /shares/a/people/b', 'DELETE /shares/a/people/b',
    'GET /shares/a/comments', 'POST /shares/a/comments', 'PATCH /shares/a/comments/b', 'DELETE /shares/a/comments/b'];
  for (const route of routes) {
    const [method, path] = route.split(' ');
    assert.equal((await call(method, path)).status, 401, route);
    assert.equal((await call(method, path, { token: 'not.a.token' })).status, 401, `${route} with a made-up token`);
  }
});

/* ---- Accounts ---- */

test('signing up makes an account and signs it in, with the email in small letters', async () => {
  const { status, data } = await call('POST', '/auth/signup', { body: { email: 'New.Person@Example.TEST', name: '  New Person ', password: PASS } });
  assert.equal(status, 201);
  assert.equal(data.user.email, 'new.person@example.test');
  assert.equal(data.user.name, 'New Person');
  assert.equal(data.user.tier, 'BASIC');
  assert.equal((await call('GET', '/auth/me', { token: data.accessToken })).data.user.id, data.user.id);
});

test('signing up is refused for a bad email, a short name, a short password and a taken email', async () => {
  const good = { email: 'ok@example.test', name: 'Okay', password: PASS };
  for (const wrong of [{ email: 'not-an-email' }, { name: 'A' }, { password: '1234567' }, { password: undefined }]) {
    assert.equal((await call('POST', '/auth/signup', { body: { ...good, ...wrong } })).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await call('POST', '/auth/signup', { body: good })).status, 201);
  const again = await call('POST', '/auth/signup', { body: { ...good, email: 'OK@example.test' } });
  assert.equal(again.status, 409);
  assert.equal(again.data.error, 'email_taken');
});

test('signing in: the right password works; a wrong one and an unknown email get the same answer', async () => {
  const me = await person();
  assert.equal((await call('POST', '/auth/login', { body: { email: me.email.toUpperCase(), password: PASS } })).status, 200);
  const wrong = await call('POST', '/auth/login', { body: { email: me.email, password: 'something else' } });
  const unknown = await call('POST', '/auth/login', { body: { email: 'nobody@example.test', password: PASS } });
  assert.equal(wrong.status, 401);
  assert.deepEqual([unknown.status, unknown.data], [wrong.status, wrong.data]);
});

test('no answer and no table holds a password or a usable refresh token', async () => {
  const me = await person();
  assert.ok(!JSON.stringify(me.user).match(/hash|salt/i));
  const stored = database.everything();
  assert.ok(!stored.includes(PASS));
  assert.ok(!stored.includes(me.refreshToken));
  const [a, b] = database.rowsOf('User').slice(-2);
  assert.notEqual(a.passwordHash, b.passwordHash, 'the same password is stored differently for two people');
});

test('a refresh token gives a new access token, until signing out or the 30 days are over', async () => {
  const me = await person();
  const refresh = () => call('POST', '/auth/refresh', { body: { refreshToken: me.refreshToken } });
  assert.equal((await refresh()).status, 200);

  const session = database.rowsOf('Session').at(-1);
  const until = session.expiresAt;
  session.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await refresh()).status, 401);
  session.expiresAt = until;

  assert.equal((await call('POST', '/auth/logout', { body: { refreshToken: me.refreshToken } })).status, 200);
  assert.equal((await refresh()).data.error, 'session_expired');
  assert.equal((await call('POST', '/auth/logout', { body: { refreshToken: me.refreshToken } })).status, 200, 'signing out twice is fine');
  assert.equal((await call('POST', '/auth/refresh', { body: {} })).status, 400);
});

test('signing out everywhere ends every session of this account only', async () => {
  const me = await person();
  const other = await person();
  const second = (await call('POST', '/auth/login', { body: { email: me.email, password: PASS } })).data;
  assert.equal((await call('POST', '/auth/logout-all', { token: me.token })).data.signedOut, 2);
  for (const { refreshToken } of [me, second]) {
    assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken } })).status, 401);
  }
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: other.refreshToken } })).status, 200);
});

test('the name can be changed; nothing else about the account can', async () => {
  const me = await person();
  const { data } = await call('PATCH', '/auth/me', { token: me.token, body: { name: 'Better Name', tier: 'ENTERPRISE', email: 'x@example.test' } });
  assert.deepEqual([data.user.name, data.user.tier, data.user.email], ['Better Name', 'BASIC', me.email]);
  assert.equal((await call('PATCH', '/auth/me', { token: me.token, body: { name: 'A' } })).status, 400);
});

test('changing the password needs the old one, and signs every other device out', async () => {
  const me = await person();
  const laptop = (await call('POST', '/auth/login', { body: { email: me.email, password: PASS } })).data;
  const change = (body) => call('POST', '/auth/password', { token: me.token, body: { refreshToken: me.refreshToken, ...body } });
  assert.equal((await change({ newPassword: 'another made-up one' })).data.error, 'current_password_required');
  assert.equal((await change({ currentPassword: 'wrong', newPassword: 'another made-up one' })).status, 401);
  assert.equal((await change({ currentPassword: PASS, newPassword: 'short' })).status, 400);
  assert.equal((await change({ currentPassword: PASS, newPassword: 'another made-up one' })).status, 200);

  assert.equal((await call('POST', '/auth/login', { body: { email: me.email, password: PASS } })).status, 401);
  assert.equal((await call('POST', '/auth/login', { body: { email: me.email, password: 'another made-up one' } })).status, 200);
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: me.refreshToken } })).status, 200, 'this device stays');
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: laptop.refreshToken } })).status, 401, 'the other one does not');
});

test('closing an account removes everything the server had about it', async () => {
  const me = await person();
  await call('PUT', '/documents/close-1', { token: me.token, body: meta() });
  await call('PUT', '/documents/close-1/blob', { token: me.token, raw: randomBytes(40), headers: { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': '0' } });
  assert.equal((await call('DELETE', '/auth/me', { token: me.token })).status, 200);
  for (const name of ['Session', 'DocumentMeta', 'DocumentBlob']) {
    assert.ok(!database.rowsOf(name).some((row) => row.userId === me.id), name);
  }
  assert.equal((await call('GET', '/auth/me', { token: me.token })).status, 401);
  assert.equal((await call('POST', '/auth/login', { body: { email: me.email, password: PASS } })).status, 401);
});

/* ---- Google and email links ---- */

const google = makeSigner('key-1');
const stranger = makeSigner('key-1'); // the same name, another key
const realFetch = globalThis.fetch;
globalThis.fetch = (address, options) => (String(address).startsWith('https://www.googleapis.com/')
  ? Promise.resolve(new Response(JSON.stringify({ [google.kid]: google.certificate }), { headers: { 'cache-control': 'max-age=3600' } }))
  : realFetch(address, options));

const claims = (more) => {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: `https://securetoken.google.com/${FIREBASE_PROJECT}`,
    aud: FIREBASE_PROJECT,
    iat: now - 5,
    exp: now + 3600,
    sub: `uid-${randomBytes(6).toString('hex')}`,
    email: 'someone@example.test',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...more,
  };
};
const withGoogle = (more, signer = google) => call('POST', '/auth/firebase', { body: { idToken: signer.token(claims(more)) } });

test('Google sign-in makes an account, and finds the same one next time', async () => {
  const first = await withGoogle({ sub: 'uid-a', email: 'Amna.Khan@example.test' });
  assert.equal(first.status, 200);
  assert.equal(first.data.user.name, 'Amna Khan', 'a name is made from the address when there is none');
  assert.equal(first.data.user.hasPassword, false);
  const second = await withGoogle({ sub: 'uid-a', email: 'amna.khan@example.test', name: 'Another Name' });
  assert.equal(second.data.user.id, first.data.user.id);
  assert.equal(second.data.user.name, 'Amna Khan');
});

test('an account made with Google has no password until one is set, which needs no old one', async () => {
  const { data } = await withGoogle({ sub: 'uid-b', email: 'nopass@example.test' });
  assert.equal((await call('POST', '/auth/login', { body: { email: 'nopass@example.test', password: PASS } })).data.error, 'no_password');
  assert.equal((await call('POST', '/auth/password', { token: data.accessToken, body: { newPassword: PASS } })).status, 200);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'nopass@example.test', password: PASS } })).status, 200);
});

test('a verified address joins the account it already has; an unverified one cannot take it over', async () => {
  const me = await person();
  const thief = await withGoogle({ sub: 'uid-thief', email: me.email, email_verified: false });
  assert.equal(thief.status, 403);
  assert.equal(thief.data.error, 'email_not_verified');
  assert.equal((await withGoogle({ sub: 'uid-me', email: me.email })).data.user.id, me.id);
  assert.equal((await withGoogle({ sub: 'uid-other', email: me.email })).data.error, 'account_conflict');
});

test('forged, expired and foreign sign-in tokens are refused', async () => {
  const now = Math.floor(Date.now() / 1000);
  const wrong = {
    'signed with another key': await withGoogle({}, stranger),
    expired: await withGoogle({ iat: now - 7200, exp: now - 3600 }),
    'for another project': await withGoogle({ aud: 'another-app' }),
    'from another issuer': await withGoogle({ iss: 'https://securetoken.google.com/another-app' }),
    'from an unknown key': await withGoogle({}, makeSigner('key-9')),
    'not a token': await call('POST', '/auth/firebase', { body: { idToken: 'x'.repeat(40) } }),
  };
  for (const [what, { status, data }] of Object.entries(wrong)) assert.deepEqual([status, data.error], [401, 'bad_token'], what);
  assert.equal((await withGoogle({ email: undefined })).data.error, 'no_email');
  assert.equal((await call('POST', '/auth/firebase', { body: {} })).status, 400);
});

/* ---- The document list ---- */

test('the list keeps title, type, size and date, newest first', async () => {
  const me = await person();
  await call('PUT', '/documents/list-old', { token: me.token, body: meta({ title: 'Old', deviceUpdatedAt: '2026-01-01T00:00:00Z' }) });
  await call('PUT', '/documents/list-new', { token: me.token, body: meta({ title: 'New', deviceUpdatedAt: '2026-02-01T00:00:00Z' }) });
  await call('PUT', '/documents/list-old', { token: me.token, body: meta({ title: 'Old, renamed', deviceUpdatedAt: '2026-01-02T00:00:00Z' }) });
  const { data } = await call('GET', '/documents', { token: me.token });
  assert.deepEqual(data.documents.map(({ title }) => title), ['New', 'Old, renamed']);
});

test('the list says which version of its encrypted copy the server holds', async () => {
  const me = await person();
  await call('PUT', '/documents/list-plain', { token: me.token, body: meta() });
  await call('PUT', '/documents/list-sealed', { token: me.token, body: meta() });
  const seal = (expected) => call('PUT', '/documents/list-sealed/blob', { token: me.token, raw: randomBytes(40), headers: { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': String(expected) } });
  await seal(0);
  await seal(1);
  const { data } = await call('GET', '/documents', { token: me.token });
  assert.deepEqual(Object.fromEntries(data.documents.map((doc) => [doc.id, doc.blobVersion])), { 'list-plain': null, 'list-sealed': 2 });
});

test('a request that carries document text is refused, and nothing of it is stored', async () => {
  const me = await person();
  for (const field of ['content', 'html', 'text', 'body', 'plainText']) {
    const { status, data } = await call('PUT', '/documents/leak', { token: me.token, body: meta({ [field]: 'my secret thesis' }) });
    assert.deepEqual([status, data.error], [400, 'content_not_allowed'], field);
  }
  assert.ok(!database.everything().includes('my secret thesis'));
});

test('a field the list does not know is dropped, and wrong values are refused', async () => {
  const me = await person();
  await call('PUT', '/documents/odd', { token: me.token, body: meta({ summary: 'words that should not be kept' }) });
  assert.ok(!database.everything().includes('words that should not be kept'));
  for (const wrong of [{ title: '' }, { title: 'x'.repeat(301) }, { wordCount: -1 }, { wordCount: 'many' }, { deviceUpdatedAt: 'yesterday' }]) {
    assert.equal((await call('PUT', '/documents/odd2', { token: me.token, body: meta(wrong) })).status, 400, JSON.stringify(wrong).slice(0, 40));
  }
});

test('one account cannot see, change or delete another account’s documents', async () => {
  const me = await person();
  const other = await person();
  await call('PUT', '/documents/mine', { token: me.token, body: meta() });
  assert.equal((await call('PUT', '/documents/mine', { token: other.token, body: meta({ title: 'Taken' }) })).status, 403);
  assert.equal((await call('DELETE', '/documents/mine', { token: other.token })).status, 404);
  assert.deepEqual((await call('GET', '/documents', { token: other.token })).data.documents, []);
  assert.equal((await call('GET', '/documents', { token: me.token })).data.documents[0].title, 'Chapter one');
});

test('a deleted document leaves the list, and comes back if a device saves it again', async () => {
  const me = await person();
  await call('PUT', '/documents/gone', { token: me.token, body: meta() });
  assert.equal((await call('DELETE', '/documents/gone', { token: me.token })).status, 200);
  assert.equal((await call('GET', '/documents', { token: me.token })).data.documents.length, 0);
  assert.equal((await call('DELETE', '/documents/never-was', { token: me.token })).status, 404);
  await call('PUT', '/documents/gone', { token: me.token, body: meta() });
  assert.equal((await call('GET', '/documents', { token: me.token })).data.documents.length, 1);
});

test('a very large request is refused', async () => {
  const me = await person();
  // The server answers 413 and closes the connection at once. A client still
  // sending the rest may see only the closed connection.
  const answer = await call('PUT', '/documents/big', { token: me.token, body: meta({ title: 'x'.repeat(300 * 1024) }) })
    .catch(() => ({ status: 'closed' }));
  assert.ok([413, 'closed'].includes(answer.status), String(answer.status));
  assert.equal(database.rowsOf('DocumentMeta').some(({ id }) => id === 'big'), false);
});

/* ---- Encrypted copies ---- */

const vault = () => ({ passSalt: base64(16), passIv: base64(12), wrappedByPass: base64(48), recSalt: base64(16), recIv: base64(12), wrappedByRecovery: base64(48) });
const putBlob = (me, id, bytes, version, headers) => call('PUT', `/documents/${id}/blob`, {
  token: me.token, raw: bytes, headers: { 'content-type': 'application/octet-stream', 'x-iv': base64(12), 'x-expected-version': String(version), ...headers },
});

test('the locked keys come back exactly as they were stored, to their own account only', async () => {
  const me = await person();
  const other = await person();
  assert.equal((await call('GET', '/vault', { token: me.token })).data.error, 'no_vault');
  const record = vault();
  assert.equal((await call('PUT', '/vault', { token: me.token, body: record })).status, 200);
  assert.deepEqual((await call('GET', '/vault', { token: me.token })).data.vault, record);
  assert.equal((await call('GET', '/vault', { token: other.token })).status, 404);
  assert.equal((await call('PUT', '/vault', { token: me.token, body: { ...record, wrappedByPass: '' } })).status, 400);
});

test('an encrypted copy goes up and comes back byte for byte', async () => {
  const me = await person();
  await call('PUT', '/documents/blob-1', { token: me.token, body: meta() });
  const bytes = randomBytes(5000);
  assert.equal((await putBlob(me, 'blob-1', bytes, 0)).data.version, 1);
  const { data } = await call('GET', '/documents/blob-1/blob', { token: me.token });
  assert.equal(data.version, 1);
  assert.ok(Buffer.from(data.ciphertext, 'base64').equals(bytes));
});

test('a device that has not seen the newest copy cannot overwrite it', async () => {
  const me = await person();
  await call('PUT', '/documents/blob-2', { token: me.token, body: meta() });
  await putBlob(me, 'blob-2', randomBytes(30), 0);
  await putBlob(me, 'blob-2', randomBytes(30), 1);
  const late = await putBlob(me, 'blob-2', randomBytes(30), 1);
  assert.deepEqual([late.status, late.data.error, late.data.currentVersion], [409, 'version_conflict', 2]);
  const both = await Promise.all([putBlob(me, 'blob-2', randomBytes(30), 2), putBlob(me, 'blob-2', randomBytes(30), 2)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409], 'two at the same moment: one wins');
});

test('an encrypted copy needs a real IV, some bytes, a valid id and a document of this account', async () => {
  const me = await person();
  const other = await person();
  await call('PUT', '/documents/blob-3', { token: me.token, body: meta() });
  assert.equal((await putBlob(me, 'blob-3', randomBytes(9), 0, { 'x-iv': 'short' })).status, 400);
  assert.equal((await putBlob(me, 'blob-3', randomBytes(9), 0, { 'x-expected-version': '-1' })).status, 400);
  assert.equal((await putBlob(me, 'blob-3', Buffer.alloc(0), 0)).status, 400);
  assert.equal((await putBlob(me, '..%2F..%2Fsecret', randomBytes(9), 0)).status, 400);
  assert.equal((await putBlob(me, 'blob-never-listed', randomBytes(9), 0)).status, 404);
  assert.equal((await putBlob(other, 'blob-3', randomBytes(9), 0)).status, 404);
  await putBlob(me, 'blob-3', randomBytes(9), 0);
  assert.equal((await call('GET', '/documents/blob-3/blob', { token: other.token })).status, 404);
  await call('DELETE', '/documents/blob-3/blob', { token: other.token });
  assert.equal((await call('GET', '/documents/blob-3/blob', { token: me.token })).status, 200, 'another account cannot delete it');
  await call('DELETE', '/documents/blob-3/blob', { token: me.token });
  assert.equal((await call('GET', '/documents/blob-3/blob', { token: me.token })).status, 404);
});

/* ---- Sharing between accounts ---- */

const KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const keyRecord = (more) => ({ publicKey: KEY, privateIv: base64(12), privateKey: base64(1200), discoverable: true, ...more });
const sealed = (size = 60) => ({ iv: base64(12), ciphertext: base64(size) });
const lock = () => base64(256);

/** An account that can receive documents. */
async function receiver(more) {
  const someone = await person();
  await call('POST', '/sharing/key', { token: someone.token, body: keyRecord(more) });
  return someone;
}
const shareWith = (owner, someone, permission = 'VIEW', docId = 'shared-doc', more = {}) => call('POST', '/shares', {
  token: owner.token, body: { docId, ownerKey: base64(60), title: sealed(), text: sealed(), person: { email: someone.email, permission, wrappedKey: lock() }, ...more },
});
const addPerson = (owner, id, someone, permission = 'VIEW') => call('PUT', `/shares/${id}/people`, {
  token: owner.token, body: { email: someone.email, permission, wrappedKey: lock(), keyVersion: 1 },
});
const save = (who, id, revision, keyVersion = 1, more = {}) => call('PUT', `/shares/${id}`, { token: who.token, body: { expectedRevision: revision, keyVersion, text: sealed(), ...more } });
const read = (who, id) => call('GET', `/shares/${id}`, { token: who.token });

test('a sharing key is stored once, must be a strong RSA key, and takes no other field', async () => {
  const me = await person();
  assert.equal((await call('GET', '/sharing/key', { token: me.token })).data.error, 'no_key');
  assert.equal((await call('POST', '/sharing/key', { token: me.token, body: keyRecord({ publicKey: base64(300) }) })).status, 400);
  assert.equal((await call('POST', '/sharing/key', { token: me.token, body: keyRecord({ note: 'hello' }) })).data.error, 'content_not_allowed');
  assert.equal((await call('POST', '/sharing/key', { token: me.token, body: keyRecord() })).status, 200);
  assert.equal((await call('POST', '/sharing/key', { token: me.token, body: keyRecord() })).data.error, 'key_exists');
});

test('an address is found only when its account agreed, and the two kinds of “no” look the same', async () => {
  const me = await person();
  const open = await receiver();
  const closed = await receiver({ discoverable: false });
  const find = (email) => call('POST', '/sharing/lookup', { token: me.token, body: { email } });
  assert.equal((await find(open.email)).data.publicKey, KEY);
  const [hidden, unknown] = [await find(closed.email), await find('nobody-at-all@example.test')];
  assert.equal(hidden.status, 404);
  assert.deepEqual(hidden.data, unknown.data);
  assert.equal((await find(me.email)).data.error, 'yourself');
  await call('PATCH', '/sharing/key', { token: open.token, body: { discoverable: false } });
  assert.equal((await find(open.email)).status, 404);
});

test('trying address after address is stopped after 30 in ten minutes', async () => {
  const me = await person();
  let answer;
  for (let i = 0; i < 31; i += 1) answer = await call('POST', '/sharing/lookup', { token: me.token, body: { email: `guess${i}@example.test` } });
  assert.deepEqual([answer.status, answer.data.error], [429, 'slow_down']);
});

test('a shared document reaches the person it is for, and nobody else', async () => {
  const [me, reader, outsider] = [await person(), await receiver(), await person()];
  const { status, data } = await shareWith(me, reader);
  assert.equal(status, 200);
  const { id } = data.share;
  assert.equal((await call('GET', '/shares/with-me', { token: reader.token })).data.shares[0].id, id);
  assert.equal((await read(reader, id)).data.share.role, 'VIEW');
  assert.equal((await read(me, id)).data.share.role, 'OWNER');
  assert.equal((await read(outsider, id)).status, 404);
  assert.equal((await call('GET', `/shares/${id}/status`, { token: outsider.token })).status, 404);
  assert.notEqual((await read(me, id)).data.share.wrappedKey, (await read(reader, id)).data.share.wrappedKey);
  assert.equal((await read(reader, id)).headers.get('cache-control'), 'no-store');
});

test('sharing refuses readable text, a second share of the same document, and text over 5 MB', async () => {
  const [me, reader] = [await person(), await receiver()];
  assert.equal((await shareWith(me, reader, 'VIEW', 'plain', { content: 'readable words' })).data.error, 'content_not_allowed');
  assert.equal((await shareWith(me, reader, 'OWNER', 'plain')).status, 400);
  assert.equal((await shareWith(me, reader, 'VIEW', 'twice')).status, 200);
  assert.equal((await shareWith(me, reader, 'VIEW', 'twice')).data.error, 'already_shared');
  assert.equal((await shareWith(me, reader, 'VIEW', 'huge', { text: sealed(5 * 1024 * 1024 + 64) })).status, 413);
  assert.ok(!database.everything().includes('readable words'));
});

test('someone who may only view cannot save; someone who may edit can, but cannot rename', async () => {
  const [me, reader, editor] = [await person(), await receiver(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  await addPerson(me, id, editor, 'EDIT');
  assert.equal((await save(reader, id, 1)).data.error, 'view_only');
  assert.equal((await save(editor, id, 1)).data.revision, 2);
  assert.notEqual((await save(editor, id, 2, 1, { title: sealed() })).status, 200);
  assert.equal((await save(me, id, 2, 1, { title: sealed() })).data.revision, 3);
});

test('two people saving over each other: the second is told, and who changed it', async () => {
  const [me, editor] = [await person(), await receiver()];
  const { id } = (await shareWith(me, editor, 'EDIT')).data.share;
  await save(editor, id, 1);
  const late = await save(me, id, 1);
  assert.deepEqual([late.status, late.data.error, late.data.revision, late.data.changedBy], [409, 'revision_conflict', 2, 'someone']);
  const both = await Promise.all([save(me, id, 2), save(editor, id, 2)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
});

test('permission can be changed, and only by the owner', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  const pid = (await call('GET', '/shares/mine', { token: me.token })).data.shares[0].people[0].id;
  assert.equal((await call('PATCH', `/shares/${id}/people/${pid}`, { token: reader.token, body: { permission: 'EDIT' } })).status, 404);
  assert.equal((await save(reader, id, 1)).status, 403);
  assert.equal((await call('PATCH', `/shares/${id}/people/${pid}`, { token: me.token, body: { permission: 'EDIT' } })).status, 200);
  assert.equal((await save(reader, id, 1)).status, 200);
});

test('removing a person ends their access at once, and the text waits for a new key', async () => {
  const [me, stays, leaves] = [await person(), await receiver(), await receiver()];
  const { id } = (await shareWith(me, stays, 'EDIT')).data.share;
  await addPerson(me, id, leaves, 'EDIT');
  const mine = async () => (await call('GET', '/shares/mine', { token: me.token })).data.shares[0];
  const { people: list } = await mine();
  const idOf = (someone) => list.find(({ email }) => email === someone.email).id;
  await call('DELETE', `/shares/${id}/people/${idOf(leaves)}`, { token: me.token });
  assert.equal((await read(leaves, id)).status, 404);
  assert.equal((await save(leaves, id, 1)).status, 404);
  assert.equal((await save(stays, id, 1)).data.error, 'rekey_needed');

  const rekey = (who, left) => call('POST', `/shares/${id}/rekey`, {
    token: who.token, body: { expectedRevision: 1, keyVersion: 1, ownerKey: base64(60), title: sealed(), text: sealed(), people: left },
  });
  const left = [{ id: idOf(stays), wrappedKey: lock() }];
  assert.equal((await rekey(stays, left)).status, 404, 'only the owner replaces the key');
  assert.equal((await rekey(me, [])).status, 409, 'nobody on the list may be forgotten');
  assert.equal((await mine()).keyVersion, 1, 'a refused change leaves the key as it was');
  assert.equal((await rekey(me, left)).data.keyVersion, 2);
  assert.equal((await save(stays, id, 1, 1)).data.error, 'key_changed');
  assert.equal((await save(stays, id, 1, 2)).status, 200);
});

test('a person can leave by themselves; a stranger cannot remove anyone', async () => {
  const [me, reader, outsider] = [await person(), await receiver(), await person()];
  const { id } = (await shareWith(me, reader)).data.share;
  const pid = (await call('GET', '/shares/with-me', { token: reader.token })).data.shares[0].personId;
  await call('DELETE', `/shares/${id}/people/${pid}`, { token: outsider.token });
  assert.equal((await read(reader, id)).status, 200);
  await call('DELETE', `/shares/${id}/people/${pid}`, { token: reader.token });
  assert.equal((await read(reader, id)).status, 404);
  assert.deepEqual((await call('GET', '/shares/with-me', { token: reader.token })).data.shares, []);
});

test('stopping a share, or deleting the document, takes it away from everyone', async () => {
  const [me, reader] = [await person(), await receiver()];
  const first = (await shareWith(me, reader, 'VIEW', 'stop-1')).data.share.id;
  await call('DELETE', `/shares/${first}`, { token: reader.token });
  assert.equal((await read(reader, first)).status, 200, 'only the owner can stop it');
  await call('DELETE', `/shares/${first}`, { token: me.token });
  assert.equal((await read(reader, first)).status, 404);

  await call('PUT', '/documents/stop-2', { token: me.token, body: meta() });
  const second = (await shareWith(me, reader, 'VIEW', 'stop-2')).data.share.id;
  await call('DELETE', '/documents/stop-2', { token: me.token });
  assert.equal((await read(reader, second)).status, 404);
});

/* ---- Comments on a shared document ---- */

const newComment = (more) => ({ id: randomBytes(12).toString('hex'), keyVersion: 1, body: sealed(), ...more });
const comment = async (who, id, more) => {
  const body = newComment(more);
  return { ...await call('POST', `/shares/${id}/comments`, { token: who.token, body }), id: body.id };
};
const commentsOf = (who, id) => call('GET', `/shares/${id}/comments`, { token: who.token });
const resolve = (who, id, cid, resolved = true) => call('PATCH', `/shares/${id}/comments/${cid}`, { token: who.token, body: { resolved } });
const uncomment = (who, id, cid) => call('DELETE', `/shares/${id}/comments/${cid}`, { token: who.token });
const personIdOf = async (owner, someone) => (await call('GET', '/shares/mine', { token: owner.token }))
  .data.shares[0].people.find(({ email }) => email === someone.email).id;

test('everyone who can read a document can comment and answer; a stranger sees nothing', async () => {
  const [me, reader, outsider] = [await person('Owner Name'), await receiver(), await person()];
  const { id } = (await shareWith(me, reader, 'VIEW')).data.share;
  const first = await comment(reader, id);
  assert.equal(first.status, 200, 'someone who may only view can comment');
  assert.equal((await comment(me, id, { parentId: first.id })).status, 200);
  assert.equal((await comment(me, id, { id: first.id })).data.error, 'comment_exists', 'sent twice, kept once');

  const seen = (await commentsOf(reader, id)).data;
  assert.deepEqual(seen.comments.map((entry) => [entry.parentId, entry.author.isYou, entry.author.isOwner]), [[null, true, false], [first.id, false, true]]);
  assert.equal(seen.comments[1].author.name, 'Owner Name');
  assert.ok(!JSON.stringify(seen).includes('@'), 'a reader is not told any address');
  assert.equal((await commentsOf(me, id)).data.comments[0].author.email, reader.email);

  for (const answer of [await commentsOf(outsider, id), await comment(outsider, id), await resolve(outsider, id, first.id), await uncomment(outsider, id, first.id)]) {
    assert.deepEqual([answer.status, answer.data.error], [404, 'not_shared']);
  }
  assert.equal((await commentsOf(me, id)).data.comments.length, 2);
});

test('a comment that is readable, too long, or not in shape is refused', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  assert.equal((await comment(reader, id, { text: 'readable words' })).data.error, 'content_not_allowed');
  assert.equal((await comment(reader, id, { body: { ...sealed(), quote: 'readable words' } })).data.error, 'content_not_allowed');
  assert.equal((await comment(reader, id, { body: 'readable words' })).status, 400);
  assert.equal((await comment(reader, id, { body: sealed(9000) })).status, 413);
  assert.equal((await comment(reader, id, { id: 'short' })).status, 400);
  assert.equal((await comment(reader, id, { parentId: 'no-such-comment-here' })).data.error, 'no_comment');
  assert.equal((await comment(reader, id, { keyVersion: 2 })).data.error, 'key_changed');
  const { comments, commentRevision } = (await commentsOf(me, id)).data;
  assert.deepEqual([comments.length, commentRevision], [0, 0], 'a refused comment changes nothing');
});

test('anyone may resolve and reopen a thread; only its writer or the owner may delete it', async () => {
  const [me, reader, other] = [await person(), await receiver(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  await addPerson(me, id, other);
  const mine = await comment(me, id);
  const answer = await comment(reader, id, { parentId: mine.id });
  assert.equal((await comment(other, id, { parentId: answer.id })).data.error, 'no_comment', 'an answer belongs to the first comment');

  assert.equal((await resolve(other, id, mine.id)).status, 200);
  assert.ok((await commentsOf(me, id)).data.comments[0].resolvedAt);
  await resolve(reader, id, mine.id, false);
  assert.equal((await commentsOf(me, id)).data.comments[0].resolvedAt, null);
  assert.equal((await resolve(me, id, answer.id)).status, 404, 'an answer is not resolved by itself');

  assert.equal((await uncomment(other, id, answer.id)).status, 404);
  assert.equal((await uncomment(reader, id, mine.id)).status, 404);
  assert.equal((await uncomment(reader, id, answer.id)).status, 200, 'their own');
  await comment(reader, id, { parentId: mine.id });
  assert.equal((await uncomment(me, id, mine.id)).status, 200);
  assert.deepEqual((await commentsOf(me, id)).data.comments, [], 'the answers go with it');
});

test('a change to the comments is told to the others, and does not count as a change to the text', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  const status = async () => (await call('GET', `/shares/${id}/status`, { token: reader.token })).data;
  const before = await status();
  const { id: cid } = await comment(me, id);
  await resolve(me, id, cid);
  const after = await status();
  assert.deepEqual([after.commentRevision - before.commentRevision, after.revision - before.revision], [2, 0]);
  const [row] = (await call('GET', '/shares/mine', { token: me.token })).data.shares;
  assert.deepEqual([row.comments, row.commentRevision], [1, after.commentRevision]);
});

test('someone who was removed loses the comments too, and a new key comes with every comment', async () => {
  const [me, stays, leaves] = [await person(), await receiver(), await receiver()];
  const { id } = (await shareWith(me, stays)).data.share;
  await addPerson(me, id, leaves);
  const first = await comment(leaves, id);
  const answer = await comment(stays, id, { parentId: first.id });
  await resolve(me, id, first.id);
  const before = (await commentsOf(me, id)).data.comments;
  await call('DELETE', `/shares/${id}/people/${await personIdOf(me, leaves)}`, { token: me.token });
  assert.equal((await commentsOf(leaves, id)).status, 404);
  assert.equal((await comment(leaves, id)).status, 404);
  assert.equal((await comment(stays, id)).data.error, 'rekey_needed');

  const left = [{ id: await personIdOf(me, stays), wrappedKey: lock() }];
  const rekey = (comments) => call('POST', `/shares/${id}/rekey`, {
    token: me.token, body: { expectedRevision: 1, keyVersion: 1, ownerKey: base64(60), title: sealed(), text: sealed(), people: left, comments },
  });
  assert.equal((await rekey(undefined)).data.error, 'reload_needed', 'a page from before there were comments');
  assert.equal((await rekey([{ id: first.id, body: sealed() }])).status, 409, 'one is missing');
  assert.deepEqual((await commentsOf(me, id)).data.comments, before, 'a refused change leaves them as they were');

  const again = sealed();
  assert.equal((await rekey([{ id: first.id, body: again }, { id: answer.id, body: null }])).status, 200);
  const { comments, keyVersion } = (await commentsOf(stays, id)).data;
  assert.equal(keyVersion, 2);
  assert.deepEqual(comments.map((entry) => entry.keyVersion), [2, 1], 'one that could not be opened stays as it is');
  assert.deepEqual(comments[0].body, again);
  assert.deepEqual(comments.map(({ id: cid, parentId, createdAt, resolvedAt }) => [cid, parentId, createdAt, resolvedAt]),
    before.map(({ id: cid, parentId, createdAt, resolvedAt }) => [cid, parentId, createdAt, resolvedAt]), 'nothing else changes');
  assert.equal((await comment(stays, id, { keyVersion: 2 })).status, 200);
});

test('comments are never deleted by accident, and never outlive the document', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  await comment(reader, id);
  assert.equal((await call('DELETE', `/shares/${id}`, { token: me.token })).data.error, 'has_comments');
  await call('DELETE', `/shares/${id}?comments=delete`, { token: reader.token });
  assert.equal((await commentsOf(me, id)).data.comments.length, 1, 'only the owner can');
  await call('DELETE', `/shares/${id}?comments=delete`, { token: me.token });
  assert.ok(!database.rowsOf('SharedComment').some((row) => row.shareId === id));
});

test('a document can have 300 comments', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader)).data.share;
  for (let i = 0; i < 300; i += 1) {
    await database.sharedComment.create({ data: { id: `made-up-comment-${i}`, shareId: id, authorId: me.id, keyVersion: 1, iv: 'x', body: 'x' } });
  }
  const more = await comment(reader, id);
  assert.deepEqual([more.status, more.data.error], [403, 'too_many']);
});

/* ---- Links to a shared document ---- */

/** A link as the owner's browser makes one, and the token somebody with the link sends. */
const newLink = (more) => {
  const token = base64(32);
  return { token, body: { tokenHash: createHash('sha256').update(token).digest('base64'), wrappedKey: base64(60), secret: base64(44), name: sealed(20), days: 30, ...more } };
};
/** Shares a document with a link only. */
const shareByLink = async (owner, docId = 'linked-doc', more = {}) => {
  const { token, body } = newLink(more);
  const answer = await call('POST', '/shares', { token: owner.token, body: { docId, ownerKey: base64(60), title: sealed(), text: sealed(), link: body } });
  return { ...answer, link: token, id: answer.data.share?.id };
};
const addLink = async (owner, id, more = {}, keyVersion = 1) => {
  const { token, body } = newLink(more);
  return { ...await call('POST', `/shares/${id}/links`, { token: owner.token, body: { ...body, keyVersion } }), link: token };
};
const withLink = (link, method, path = '', body) => call(method, `/link${path}`, { body, headers: { authorization: `Link ${link}` } });
const mineOf = async (owner, id) => (await call('GET', '/shares/mine', { token: owner.token })).data.shares.find((share) => share.id === id);

test('a link opens the document without an account, and tells no address', async () => {
  const me = await person('Owner Name');
  const { status, link, id } = await shareByLink(me);
  assert.equal(status, 200);
  const { data, headers } = await withLink(link, 'GET');
  assert.deepEqual(Object.keys(data.share).sort(), ['commentRevision', 'expiresAt', 'keyVersion', 'name', 'owner', 'revision', 'text', 'title', 'updatedAt', 'wrappedKey']);
  assert.deepEqual(data.share.owner, { name: 'Owner Name' });
  assert.ok(!JSON.stringify(data).includes('@'));
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.deepEqual((await withLink(link, 'GET', '/status')).data, { revision: 1, commentRevision: 0, keyVersion: 1 });

  assert.equal((await save(me, id, 1)).status, 200);
  assert.equal((await withLink(link, 'GET', '/status')).data.revision, 2, 'it follows the changes');
  const days = (new Date(data.share.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 29.9 && days <= 30);
  assert.ok(!database.everything().includes(link), 'what a visitor sends is not kept');
});

test('a wrong link, no link, an account and an old link are all told the same, and see nothing', async () => {
  const me = await person();
  const { link, id } = await shareByLink(me);
  const answers = [await withLink(base64(32), 'GET'), await call('GET', '/link'), await call('GET', '/link', { token: me.token }), await withLink('short', 'GET')];
  const setExpiry = (expiresAt) => database.shareLink.updateMany({ where: { shareId: id }, data: { expiresAt } });
  await setExpiry(new Date(Date.now() - 1000));
  for (const [method, path, body] of [['GET', ''], ['GET', '/status'], ['GET', '/comments'], ['POST', '/comments', newComment()], ['PATCH', '/comments/some-comment-here', { resolved: true }], ['DELETE', '/comments/some-comment-here']]) {
    answers.push(await withLink(link, method, path, body));
  }
  for (const answer of answers) assert.deepEqual([answer.status, answer.data.error, answer.data.message], [404, 'link_ended', answers[0].data.message]);
  assert.equal(database.rowsOf('SharedDocument').find((entry) => entry.id === id).commentRevision, 0);
  await setExpiry(new Date(Date.now() + 60_000));
  assert.equal((await withLink(link, 'GET')).status, 200);
  assert.equal((await call('GET', `/shares/${id}`, { headers: { authorization: `Link ${link}` } })).status, 401, 'a link is not a sign-in');
});

test('someone with a link can comment, answer, resolve, and delete only their own', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader, 'EDIT', 'linked-comments')).data.share;
  const [first, second] = [await addLink(me, id), await addLink(me, id)];
  const theirs = newComment();
  assert.equal((await withLink(first.link, 'POST', '/comments', theirs)).status, 200);
  const mine = await comment(me, id);
  assert.equal((await withLink(first.link, 'POST', '/comments', newComment({ parentId: mine.id }))).status, 200);
  assert.equal((await withLink(first.link, 'POST', '/comments', newComment({ text: 'readable words' }))).data.error, 'content_not_allowed');

  const seen = async (link) => (await withLink(link, 'GET', '/comments')).data.comments.map(({ author }) => [author.isYou, author.isOwner, author.viaLink]);
  assert.deepEqual(await seen(first.link), [[true, false, true], [false, true, false], [true, false, true]]);
  assert.deepEqual((await seen(second.link)).map(([isYou]) => isYou), [false, false, false], 'another link is another person');
  assert.ok(!JSON.stringify((await withLink(first.link, 'GET', '/comments')).data).includes('@'));
  assert.deepEqual((await commentsOf(reader, id)).data.comments.map(({ author }) => author.isYou), [false, false, false]);

  assert.equal((await withLink(first.link, 'PATCH', `/comments/${mine.id}`, { resolved: true })).status, 200);
  for (const link of [first.link, second.link]) assert.equal((await withLink(link, 'DELETE', `/comments/${mine.id}`)).data.error, 'no_comment');
  assert.equal((await withLink(second.link, 'DELETE', `/comments/${theirs.id}`)).data.error, 'no_comment');
  assert.equal((await uncomment(reader, id, theirs.id)).status, 404);
  assert.equal((await withLink(first.link, 'DELETE', `/comments/${theirs.id}`)).status, 200);
  assert.equal((await commentsOf(me, id)).data.comments.length, 2);
});

test('a deleted link opens nothing, its comments stay, and the document waits for a new key', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader, 'EDIT', 'link-ends')).data.share;
  const [ends, stays] = [await addLink(me, id), await addLink(me, id)];
  await withLink(ends.link, 'POST', '/comments', newComment());
  const lid = ends.data.link.id;
  await call('DELETE', `/shares/${id}/links/${lid}`, { token: reader.token });
  assert.equal((await withLink(ends.link, 'GET')).status, 200, 'only the owner ends it');
  await call('DELETE', `/shares/${id}/links/${lid}`, { token: me.token });
  assert.equal((await withLink(ends.link, 'GET')).status, 404);
  assert.equal((await save(reader, id, 1)).data.error, 'rekey_needed');
  assert.equal((await withLink(stays.link, 'POST', '/comments', newComment())).data.error, 'rekey_needed');
  assert.equal((await addLink(me, id)).data.error, 'key_changed');
  const { comments } = (await commentsOf(me, id)).data;
  assert.deepEqual(comments.map(({ author }) => author.viaLink), [true]);

  const wrappedKey = base64(60);
  const people = [{ id: (await mineOf(me, id)).people[0].id, wrappedKey: lock() }];
  const rekey = (links) => call('POST', `/shares/${id}/rekey`, {
    token: me.token,
    body: { expectedRevision: 1, keyVersion: 1, ownerKey: base64(60), title: sealed(), text: sealed(), links, comments: [{ id: comments[0].id, body: sealed() }], people },
  });
  assert.equal((await rekey(undefined)).data.error, 'reload_needed', 'a page from before there were links');
  assert.equal((await rekey([])).status, 409, 'no link may be forgotten');
  assert.equal((await rekey([{ id: stays.data.link.id, wrappedKey }])).status, 200);
  const { share } = (await withLink(stays.link, 'GET')).data;
  assert.deepEqual([share.keyVersion, share.wrappedKey], [2, wrappedKey]);
  assert.equal((await withLink(stays.link, 'POST', '/comments', newComment({ keyVersion: 2 }))).status, 200);
});

test('a link takes nothing readable, lasts 90 days at most, and a document can have 10', async () => {
  const me = await person();
  const { id } = await shareByLink(me);
  assert.equal((await addLink(me, id, { label: 'readable words' })).data.error, 'content_not_allowed');
  assert.equal((await addLink(me, id, { name: 'readable words' })).status, 400);
  assert.equal((await addLink(me, id, { days: 91 })).status, 400);
  assert.equal((await addLink(me, id, { days: 0 })).status, 400);
  assert.equal((await addLink(await person(), id)).status, 404);
  assert.equal((await addLink(me, id, {}, 2)).data.error, 'key_changed');
  for (let i = 0; i < 9; i += 1) assert.equal((await addLink(me, id)).status, 200);
  assert.deepEqual((await addLink(me, id)).data.error, 'too_many');
  assert.equal((await mineOf(me, id)).links.length, 10);

  const { body } = newLink();
  const both = { docId: 'both', ownerKey: base64(60), title: sealed(), text: sealed(), link: body, person: { email: me.email, permission: 'VIEW', wrappedKey: lock() } };
  assert.equal((await call('POST', '/shares', { token: me.token, body: both })).status, 400);
  assert.equal((await call('POST', '/shares', { token: me.token, body: { ...both, link: undefined, person: undefined } })).status, 400);
});

test('a page from before there were links cannot end a document that has one; deleting the document does', async () => {
  const me = await person();
  await call('PUT', '/documents/linked-end', { token: me.token, body: meta() });
  const { link, id } = await shareByLink(me, 'linked-end');
  assert.equal((await call('DELETE', `/shares/${id}`, { token: me.token })).data.error, 'has_links');
  assert.equal((await withLink(link, 'GET')).status, 200);
  await call('DELETE', '/documents/linked-end', { token: me.token });
  assert.equal((await withLink(link, 'GET')).status, 404);
  assert.ok(!database.rowsOf('ShareLink').some((row) => row.shareId === id));
});

test('a document can be shared with 20 people, and an account can share 50 documents', async () => {
  const [me, reader] = [await person(), await receiver()];
  const { id } = (await shareWith(me, reader, 'VIEW', 'crowd')).data.share;
  // Put in the table directly: sharing with them one by one would reach the limit on looking addresses up first.
  for (let i = 0; i < 19; i += 1) {
    const { id: userId } = await database.user.create({ data: { email: `crowd${i}@example.test`, name: 'Crowd' } });
    await database.shareGrant.create({ data: { shareId: id, userId, wrappedKey: 'x' } });
  }
  const add = await addPerson(me, id, await receiver());
  assert.deepEqual([add.status, add.data.error], [403, 'too_many']);

  const row = database.rowsOf('SharedDocument').at(-1);
  for (let i = 0; i < 49; i += 1) await database.sharedDocument.create({ data: { ...row, id: `many-${i}`, docId: `many-${i}` } });
  assert.equal((await shareWith(me, reader, 'VIEW', 'one-too-many')).data.error, 'too_many');
});

/* ---- Room codes ---- */

/** One browser in a room. `next()` waits for the next thing that reaches it. A guest passes `?join=1`, as the app does. */
function join(room, query = '') {
  const socket = new WebSocket(`ws://localhost:${port}/signal/${room}${query}`);
  const heard = [];
  const waiting = [];
  const tell = (item) => (waiting.length ? waiting.shift()(item) : heard.push(item));
  socket.onmessage = ({ data }) => tell(data);
  socket.onclose = ({ code }) => tell(`closed ${code}`);
  const opened = new Promise((resolve) => { socket.onopen = resolve; });
  return { socket, opened, next: () => (heard.length ? Promise.resolve(heard.shift()) : new Promise((resolve) => { waiting.push(resolve); })) };
}

test('a room passes messages between two browsers, turns a third away, and closes when one leaves', async () => {
  const host = join('room-1');
  await host.opened;
  const guest = join('room-1');
  await guest.opened;
  assert.equal(JSON.parse(await host.next()).type, 'peer-joined');
  host.socket.send('offer');
  assert.equal(await guest.next(), 'offer');
  guest.socket.send('answer');
  assert.equal(await host.next(), 'answer');
  assert.equal(await join('room-1').next(), 'closed 4000');

  const elsewhere = join('room-2');
  await elsewhere.opened;
  host.socket.close();
  assert.equal(await guest.next(), 'closed 4001');
  elsewhere.socket.close();
  assert.match(await elsewhere.next(), /^closed/, 'another room heard nothing of it');
});

test('a code nobody is sharing is refused, and a room nobody joins ends by telling its host', async () => {
  assert.equal(await join('room-3', '?join=1').next(), 'closed 4002');

  const host = join('room-3');
  await host.opened;
  const guest = join('room-3', '?join=1');
  await guest.opened;
  assert.equal(JSON.parse(await host.next()).type, 'peer-joined', 'the refusal left no room behind');
  host.socket.close();
  assert.equal(await guest.next(), 'closed 4001');
  assert.equal(await join('room-3', '?join=1').next(), 'closed 4002', 'a code whose owner has left');

  process.env.SIGNAL_ROOM_TIMEOUT_MS = '200';
  try {
    const alone = join('room-4');
    await alone.opened;
    assert.equal(await alone.next(), 'closed 4003');
  } finally {
    delete process.env.SIGNAL_ROOM_TIMEOUT_MS;
  }
  assert.equal(await join('room-4', '?join=1').next(), 'closed 4002', 'an expired code');

  const again = join('room-4');
  await again.opened;
  const late = join('room-4', '?join=1');
  await late.opened;
  assert.equal(JSON.parse(await again.next()).type, 'peer-joined', 'the code can be made again');
  again.socket.close();
  assert.equal(await late.next(), 'closed 4001');
});

/* ---- Nobody can fill the server's memory ---- */

test('a list that is far too long is refused without going through it', async () => {
  const me = await person();
  const sealed = { iv: base64(12), ciphertext: base64(40) };
  const rekey = (people) => call('POST', '/shares/any/rekey', {
    token: me.token, body: { expectedRevision: 1, keyVersion: 1, ownerKey: base64(60), title: sealed, text: sealed, people },
  });
  const { status, data } = await rekey(Array(21).fill(0));
  assert.deepEqual([status, data.message], [400, 'There are too many entries in that request.'], 'only the length was looked at');
  const start = Date.now();
  assert.equal((await rekey(Array(3_000_000).fill(0))).status, 400);
  assert.ok(Date.now() - start < 2500, 'looking at each entry takes far longer, and half a GB of memory');
  assert.equal((await rekey([])).status, 404, 'a list that fits is looked at as before');
});

test('a sharing code takes no message larger than a browser sends, and ends when the other side does not read', { timeout: 20000 }, async () => {
  const host = join('room-5');
  await host.opened;
  const guest = join('room-5', '?join=1');
  await guest.opened;
  await host.next(); // peer-joined
  guest.socket.send('x'.repeat(60_000));
  assert.equal((await host.next()).length, 60_000);
  host.socket.send('x'.repeat(70_000));
  assert.match(await host.next(), /^closed 10/);
  assert.equal(await guest.next(), 'closed 4001');

  const sender = join('room-6');
  await sender.opened;
  const deaf = connect(port, 'localhost', () => {
    deaf.pause();
    deaf.write(`GET /signal/room-6?join=1 HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${base64(16)}\r\n\r\n`);
  });
  deaf.on('error', () => {});
  assert.equal(JSON.parse(await sender.next()).type, 'peer-joined');
  const ended = sender.next();
  for (let sent = 0; sent < 2000 && sender.socket.readyState === WebSocket.OPEN; sent += 1) {
    sender.socket.send('x'.repeat(60_000));
    if (sent % 20 === 0) await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  assert.equal(await Promise.race([ended, new Promise((resolve) => { setTimeout(resolve, 5000, 'still open').unref(); })]), 'closed 4001');
  deaf.destroy();
});

test('a visitor who only asks for answers, and reads none, is cut off', { timeout: 20000 }, async () => {
  const visitor = connect(port, 'localhost');
  const gone = new Promise((resolve) => { visitor.on('error', () => resolve(true)); visitor.on('close', () => resolve(true)); });
  await new Promise((resolve) => { visitor.on('connect', resolve); });
  visitor.write(`GET /signal/room-7 HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${base64(16)}\r\n\r\n`);
  visitor.pause();
  const ping = Buffer.concat([Buffer.from([0x89, 0x80 | 125, 0, 0, 0, 0]), Buffer.alloc(125)]); // a frame that must be answered
  const many = Buffer.concat(Array(5000).fill(ping));
  let over = false;
  gone.then(() => { over = true; });
  for (let i = 0; i < 400 && !over; i += 1) await new Promise((resolve) => { if (visitor.write(many)) setImmediate(resolve); else { visitor.once('drain', resolve); gone.then(resolve); } });
  assert.equal(await Promise.race([gone, new Promise((resolve) => { setTimeout(resolve, 5000, 'still connected').unref(); })]), true);
  visitor.destroy();
});
