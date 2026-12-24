/**
 * guards.js — the two checks every protected route needs.
 *
 *   requireUser  the request carries a valid access token
 *   requireTier  …and the account's plan is high enough
 *
 * Tiers are ordered, so PREMIUM passes a BASIC check but not the other way.
 */
import { prisma } from './prisma.js';

const ORDER = { BASIC: 0, PREMIUM: 1, ENTERPRISE: 2 };

/** What the id of a document may look like. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Fastify hook: rejects with 401 unless the access token is valid and its session has not ended. */
export async function requireUser(request, reply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' });
  }
  const { sid, sub } = request.user;
  const session = sid ? await prisma.session.findUnique({ where: { id: sid }, include: { user: true } }) : null;
  if (!session || session.revokedAt || session.userId !== sub) {
    return reply.code(401).send({ error: 'unauthorized', message: 'Sign in again.' });
  }
  request.account = session.user;
  return undefined;
}

/** Fastify hook factory: use after requireUser. */
export function requireTier(minimum) {
  return async (request, reply) => {
    const has = ORDER[request.account?.tier] ?? -1;
    if (has < (ORDER[minimum] ?? 0)) {
      return reply.code(403).send({
        error: 'upgrade_required',
        message: `This needs the ${minimum.toLowerCase()} plan.`,
        tier: request.account?.tier ?? null,
      });
    }
    return undefined;
  };
}
