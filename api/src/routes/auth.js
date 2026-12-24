/**
 * auth.js — sign up, sign in, stay signed in, sign out.
 *
 *   POST /auth/signup    { email, name, password }      → user + tokens
 *   POST /auth/login     { email, password }            → user + tokens
 *   POST /auth/refresh   { refreshToken }               → a new access token
 *   POST /auth/logout    { refreshToken }               → that device is out
 *   GET  /auth/me                                       → the signed-in user
 *
 * Note what is *not* here: nothing in this file can read a document. Accounts
 * and documents are deliberately separate — see routes/documents.js.
 *
 * Passwords and new accounts are counted per visitor (lib/limits.js), or
 * somebody could try passwords all day.
 */
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { accessTokenFor, beginSession, findSession, publicUser, revokeSession } from '../lib/tokens.js';
import { addressOf, limit, slowDown } from '../lib/limits.js';
import { requireUser } from '../lib/guards.js';

const email = z.string().trim().toLowerCase().max(200).email('That email address does not look right.');
const name = z.string().trim().min(2, 'Please give a name.').max(80);

const signupBody = z.object({
  email,
  name,
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
});

const loginBody = z.object({
  email,
  password: z.string().min(1).max(200),
});

const refreshBody = z.object({ refreshToken: z.string().min(10).max(200) });

const passwordBody = z.object({
  // Only needed when the account already has one. An account that got in by
  // Google or by an emailed link has nothing to prove here — proving the
  // address *was* the proof.
  currentPassword: z.string().min(1).max(200).optional(),
  newPassword: z.string().min(8, 'Use at least 8 characters.').max(200),
});

// Wrong passwords for one account from one visitor, all from one visitor (a
// whole class can share an address), and new accounts.
const passwords = limit(10, 15);
const visits = limit(100, 15);
const signups = limit(60, 60);

/** Turns a zod error into one plain sentence for the user. */
const firstProblem = (error) => error.issues[0]?.message ?? 'Please check what you typed.';

export default async function authRoutes(app) {
  app.post('/auth/signup', async (request, reply) => {
    const parsed = signupBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: firstProblem(parsed.error) });

    const wait = signups.take(addressOf(request));
    if (wait) return slowDown(reply, wait);

    if (await prisma.user.findUnique({ where: { email: parsed.data.email } })) {
      return reply.code(409).send({ error: 'email_taken', message: 'An account with this email already exists.' });
    }

    const { hash, salt } = await hashPassword(parsed.data.password);
    const user = await prisma.user.create({
      data: { email: parsed.data.email, name: parsed.data.name, passwordHash: hash, passwordSalt: salt },
    });
    return reply.code(201).send(await beginSession(app, user, request.headers['user-agent']));
  });

  app.post('/auth/login', async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: firstProblem(parsed.error) });

    const visitor = addressOf(request);
    const pair = `${visitor} ${parsed.data.email}`;
    const wait = passwords.take(pair) || visits.take(visitor);
    if (wait) return slowDown(reply, wait);

    const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    // The same answer either way, and just as slow, so nobody can use this to
    // discover which email addresses have accounts.
    const wrong = { error: 'bad_credentials', message: 'That email and password do not match.' };
    if (!user) {
      await verifyPassword(parsed.data.password);
      return reply.code(401).send(wrong);
    }
    if (!user.passwordHash || !user.passwordSalt) {
      // The account exists but has no password: it was made with Google or an
      // email link. Saying so is safe — they already proved the address once.
      return reply.code(409).send({
        error: 'no_password',
        message: 'This account has no password. Sign in with Google or an email link, then choose one in Settings.',
      });
    }
    if (!(await verifyPassword(parsed.data.password, user.passwordHash, user.passwordSalt))) {
      return reply.code(401).send(wrong);
    }

    passwords.forget(pair);
    visits.giveBack(visitor);
    return reply.send(await beginSession(app, user, request.headers['user-agent']));
  });

  app.post('/auth/refresh', async (request, reply) => {
    const parsed = refreshBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: 'No refresh token was sent.' });

    const session = await findSession(parsed.data.refreshToken);
    if (!session) {
      return reply.code(401).send({ error: 'session_expired', message: 'Please sign in again.' });
    }
    return reply.send({ user: publicUser(session.user), accessToken: accessTokenFor(app, session.user, session.id) });
  });

  app.post('/auth/logout', async (request, reply) => {
    const parsed = refreshBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: 'No refresh token was sent.' });
    await revokeSession(parsed.data.refreshToken);
    return reply.send({ ok: true }); // already signed out is still success
  });

  app.get('/auth/me', { preHandler: requireUser }, async (request) => ({
    user: publicUser(request.account),
  }));

  /**
   * PATCH /auth/me — the name shown around the app.
   *
   * The email address is deliberately not editable here. Changing it would
   * move the account to an inbox nobody has proved they can read, and every
   * way back in (the sign-in link, "forgot password") runs through that inbox.
   * It needs a verification round trip, which does not exist yet; pretending
   * otherwise would be the sort of half-feature that loses someone's account.
   */
  app.patch('/auth/me', { preHandler: requireUser }, async (request, reply) => {
    const parsed = z.object({ name }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: firstProblem(parsed.error) });

    const user = await prisma.user.update({
      where: { id: request.account.id },
      data: { name: parsed.data.name },
    });
    return reply.send({ user: publicUser(user) });
  });

  /**
   * POST /auth/logout-all — sign out everywhere, this device included.
   *
   * Every session of the account is deleted, so a browser left signed in on a
   * shared computer is shut out at once. This is the button someone reaches
   * for after losing a laptop.
   */
  app.post('/auth/logout-all', { preHandler: requireUser }, async (request, reply) => {
    const { count } = await prisma.session.deleteMany({ where: { userId: request.account.id } });
    return reply.send({ ok: true, signedOut: count });
  });

  /**
   * DELETE /auth/me — close the account.
   *
   * What this can and cannot reach is worth being clear about. It erases the
   * account and everything the server holds: the name, the email, the
   * sessions, and the document titles and dates. It cannot touch the
   * documents themselves — those are in the browser, which is the whole point
   * of DocuMend — so the app clears them on its side before calling this.
   */
  app.delete('/auth/me', { preHandler: requireUser }, async (request, reply) => {
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { userId: request.account.id } }),
      prisma.documentMeta.deleteMany({ where: { userId: request.account.id } }),
      prisma.user.delete({ where: { id: request.account.id } }),
    ]);
    return reply.send({ ok: true });
  });

  /**
   * POST /auth/password — set or change this account's password.
   *
   * This is the end of the "forgot password" journey. DocuMend does not email
   * a reset link of its own; it emails the same one-time sign-in link, which
   * puts the person back inside their account. Once they are in — proven by
   * the access token on this request — they may set a new password, without
   * the old one: `proved` is in the token that signing in this way gives, and
   * in no token after it. A session that was left open somewhere proves
   * nothing, so there the old password is asked for.
   *
   * That is deliberate. A reset link and a sign-in link prove exactly the same
   * thing (this person can read that inbox), so keeping two of them would mean
   * two sets of tokens to expire and two ways to get it wrong.
   */
  app.post('/auth/password', { preHandler: requireUser }, async (request, reply) => {
    const parsed = passwordBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid', message: firstProblem(parsed.error) });

    const account = request.account;
    const hasPassword = Boolean(account.passwordHash && account.passwordSalt);

    if (hasPassword && !request.user.proved) {
      if (!parsed.data.currentPassword) {
        return reply.code(400).send({
          error: 'current_password_required',
          message: 'Type your current password to change it.',
        });
      }
      const wait = passwords.take(account.id);
      if (wait) return slowDown(reply, wait);
      const ok = await verifyPassword(parsed.data.currentPassword, account.passwordHash, account.passwordSalt);
      if (!ok) {
        return reply.code(401).send({ error: 'bad_credentials', message: 'That current password is not right.' });
      }
      passwords.forget(account.id);
    }

    const { hash, salt } = await hashPassword(parsed.data.newPassword);
    // Every other device is signed out. If the password was changed because
    // somebody else may have had it, leaving their session alive would make
    // the change pointless.
    await prisma.$transaction([
      prisma.user.update({ where: { id: account.id }, data: { passwordHash: hash, passwordSalt: salt } }),
      prisma.session.deleteMany({ where: { userId: account.id, NOT: { id: request.user.sid } } }),
    ]);

    return reply.send({ ok: true, user: publicUser({ ...account, passwordHash: hash, passwordSalt: salt }) });
  });
}
