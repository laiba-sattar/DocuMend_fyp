/**
 * server.mjs — starts the real API (api/src/server.js) on a free port, over
 * the in-memory database. Nothing here uses api/.env or the network.
 */
import { createServer } from 'node:net';
import { createFakeDatabase } from './fake-database.mjs';

export const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

export const FIREBASE_PROJECT = 'documend-tests';

/** One server per test file: server.js starts as soon as it is imported. */
export async function startApi({ origin, port } = {}) {
  port ??= await freePort();
  Object.assign(process.env, {
    PORT: String(port),
    CORS_ORIGIN: origin,
    JWT_SECRET: 'only-for-the-automated-tests-0123456789',
    FIREBASE_PROJECT_ID: FIREBASE_PROJECT,
    LOG_LEVEL: 'silent',
    WEBSITE_SITE_NAME: 'documend-tests', // as on Azure, where the front end says who the visitor is
    DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none', // never used; a mistake would fail, not reach Neon
  });
  const database = createFakeDatabase();
  globalThis.__documendPrisma = database;
  const log = console.log;
  console.log = () => {};
  try {
    await import('../../api/src/server.js');
  } finally {
    console.log = log;
  }
  return { url: `http://localhost:${port}`, port, database };
}
