/**
 * server.js — the DocuMend API.
 *
 * Start it with `npm run dev` inside /api. It listens on http://localhost:4000
 * and the React app (http://localhost:5173) is allowed to call it.
 *
 * Routes:
 *   GET  /health        is the server (and the database) alive?
 *   /auth/*             accounts — routes/auth.js and routes/firebase.js
 *   /documents/*        metadata only — see routes/documents.js
 *   /sharing/*, /shares/*  documents shared between accounts, encrypted — routes/shares.js
 *   /link, /link/*  the same documents, opened with a link instead of an account — routes/shareLinks.js
 *   WS   /signal/:room  P2P sync's signaling relay — see routes/signal.js
 */
import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import { prisma } from './lib/prisma.js';
import authRoutes from './routes/auth.js';
import firebaseRoutes from './routes/firebase.js';
import documentRoutes from './routes/documents.js';
import signalRoutes, { SIGNAL_LIMITS } from './routes/signal.js';
import vaultRoutes from './routes/vault.js';
import shareRoutes from './routes/shares.js';
import shareLinkRoutes from './routes/shareLinks.js';

const PORT = Number(process.env.PORT ?? 4000);
const ORIGINS = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((origin) => origin.trim());

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
  console.error('\nJWT_SECRET is missing or too short. Copy api/.env.example to api/.env and fill it in.\n');
  process.exit(1);
}

const app = Fastify({
  logger: { transport: undefined, level: process.env.LOG_LEVEL ?? 'info' },
  bodyLimit: 256 * 1024, // metadata is tiny; a big body means something is wrong
});

await app.register(cors, { origin: ORIGINS, credentials: true });
await app.register(jwt, { secret: process.env.JWT_SECRET });
await app.register(websocket, { options: SIGNAL_LIMITS });

// PostgreSQL cannot store the character with code 0, and no honest request has one.
const noZero = () => Object.assign(new Error('That request holds a character that cannot be stored.'), { statusCode: 400 });

app.addHook('onRequest', async (request, reply) => {
  // Answers belong to one person and are JSON: nothing to keep, to guess at, or to show as a page.
  reply.headers({
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  });
  if (request.url.includes('%00')) throw noZero();
});

// A DELETE often arrives with `content-type: application/json` and no body.
// Fastify rejects that by default; an empty body simply means "no fields".
app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
  if (!body || body.trim() === '') return done(null, {});
  if (/(?<!\\)(?:\\\\)*\\u0000/.test(body)) return done(noZero(), undefined);
  try {
    done(null, JSON.parse(body));
  } catch {
    const error = new Error('The request body is not valid JSON.');
    error.statusCode = 400;
    done(error, undefined);
  }
});

/**
 * One shape for every error, so the app never has to guess. Set before the
 * routes: each keeps the handler there was when it was registered.
 */
app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
  reply.code(status).send({
    error: status === 500 ? 'server_error' : (error.code ?? 'error'),
    message: status === 500 ? 'Something went wrong on the server.' : error.message,
  });
});

app.setNotFoundHandler((request, reply) => {
  reply.code(404).send({ error: 'not_found', message: `No route for ${request.method} ${request.url}.` });
});

app.get('/health', async () => {
  await prisma.$queryRaw`SELECT 1`; // the database, not just the server
  return { ok: true, service: 'documend-api', time: new Date().toISOString() };
});

await app.register(authRoutes);
await app.register(firebaseRoutes);    // Continue with Google, and email links
await app.register(documentRoutes);
await app.register(signalRoutes);      // P2P sync's signaling relay — no account needed
await app.register(vaultRoutes);       // encrypted sync: ciphertext and wrapped keys only
await app.register(shareRoutes);       // sharing between accounts: the same, one wrapped key per person
await app.register(shareLinkRoutes);   // and with a link, for someone without an account

try {
  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`DocuMend API on http://localhost:${PORT} — allowed from ${ORIGINS.join(', ')}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

// Close the database cleanly on Ctrl+C, so connections are not left hanging.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  });
}
