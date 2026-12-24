/**
 * limits.js — how often one visitor may try something.
 *
 * Counted in memory: there is one server, and a count that is lost when it
 * restarts costs nothing. A try is counted before its answer is known, so a
 * hundred sent at the same moment do not all slip through.
 */
const MINUTE_MS = 60 * 1000;
const TIDY_AT = 10_000; // entries, before the ones that are over are cleared away

/**
 * Where a request comes from. On Azure every request reaches the server from
 * Azure's own front end, which adds the visitor's address at the end of
 * X-Forwarded-For. Whatever stands before it was sent by the visitor, and
 * anywhere else so was the whole header.
 */
export function addressOf(request) {
  const forwarded = process.env.WEBSITE_SITE_NAME && String(request.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
  const address = (forwarded || request.ip).replace(/^\[(.*)\](:\d+)?$/, '$1');
  // IPv4 comes with a port. An IPv6 home has billions of addresses, all beginning the same.
  return address.includes('.') ? address.replace(/:\d+$/, '') : address.split(':').slice(0, 4).join(':');
}

/** At most `max` tries in `minutes`, for each key. */
export function limit(max, minutes) {
  const tries = new Map(); // key -> { count, until }
  return {
    /** Counts one try. Gives 0, or how many seconds to wait. */
    take(key) {
      const now = Date.now();
      if (tries.size > TIDY_AT) for (const [name, { until }] of tries) if (until <= now) tries.delete(name);
      const entry = tries.get(key);
      if (!entry || entry.until <= now) {
        tries.set(key, { count: 1, until: now + minutes * MINUTE_MS });
        return 0;
      }
      if (entry.count >= max) return Math.ceil((entry.until - now) / 1000);
      entry.count += 1;
      return 0;
    },
    /** Are the tries used up? Counts nothing. */
    reached(key) {
      const entry = tries.get(key);
      return Boolean(entry) && entry.until > Date.now() && entry.count >= max;
    },
    /** The try was a good one, so it does not count. */
    giveBack(key) {
      const entry = tries.get(key);
      if (entry) entry.count -= 1;
    },
    forget: (key) => tries.delete(key),
  };
}

export function slowDown(reply, seconds) {
  const minutes = Math.ceil(seconds / 60);
  return reply.code(429).header('retry-after', seconds).send({
    error: 'slow_down',
    message: `Too many tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, then try again.`,
  });
}
