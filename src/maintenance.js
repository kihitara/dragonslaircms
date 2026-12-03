// The scheduled job (Cron Trigger in wrangler.jsonc, every 15 minutes).
//
// runMaintenance() works for the time the run was meant for, taken from the
// event rather than the clock, so a delayed run does the work it should have.
// Each job runs inside step(), which catches and times it: one failing job
// never stops the others, and every run writes one log line with every step's
// result.
//
// Besides publishing scheduled articles, the job removes what the privacy text
// says isn't kept: IP addresses past their limit, sessions and sign-in links
// past their expiry, and sign-ups whose address was never confirmed.
//
// Stored times are mixed until the standards plan's Phase 2 rewrites them:
// sessions, locks and tokens hold ISO strings (which sort correctly against
// each other), and spam_throttle holds milliseconds. Each step compares in the
// column's own format.

import { publishScheduledArticles } from './routes/admin-articles.js';
import { deleteReaderAccount } from './readers.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

// How long after its window began a spam_throttle row is deleted. The window
// is an hour, but the job runs every 15 minutes, so deleting at 45 minutes is
// what keeps an IP address for an hour at most.
export const THROTTLE_KEEP_MS = 45 * MINUTE;
// An unconfirmed sign-up is deleted seven days after its last confirmation
// link was sent. A link lasts 24 hours, so that is six days after it expired.
export const UNCONFIRMED_AFTER_EXPIRY_MS = 6 * DAY;
// Bounded batches, so one run never does unbounded work.
const BATCH = 200;

async function step(results, name, fn) {
  const started = Date.now();
  try {
    const out = await fn();
    results.push({ step: name, ok: true, ms: Date.now() - started, ...(out ?? {}) });
  } catch (err) {
    results.push({ step: name, ok: false, ms: Date.now() - started, error: String(err?.message || err) });
  }
}

const changes = (res) => res?.meta?.changes ?? 0;

export async function runMaintenance(env, now) {
  const DB = env.DB;
  const iso = now.toISOString();
  const results = [];

  await step(results, 'publish scheduled articles', async () => ({ published: await publishScheduledArticles(env) }));

  // IP addresses. An unlocked sign-in failure count lives until the next run,
  // and a lock until the first run after it ends. login_attempts records only
  // when a lock ends, not when a failure happened, so this is the bound.
  await step(results, 'sign-in limiter', async () => ({
    deleted: changes(await DB.prepare('DELETE FROM login_attempts WHERE locked_until IS NULL OR locked_until < ?').bind(iso).run()),
  }));
  await step(results, 'comment throttle', async () => ({
    deleted: changes(await DB.prepare('DELETE FROM spam_throttle WHERE CAST(window_start AS INTEGER) < ?')
      .bind(now.getTime() - THROTTLE_KEEP_MS).run()),
  }));

  await step(results, 'expired sessions', async () => {
    const [staff, readers] = await DB.batch([
      DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(iso),
      DB.prepare('DELETE FROM reader_sessions WHERE expires_at < ?').bind(iso),
    ]);
    return { staff: changes(staff), readers: changes(readers) };
  });

  // Spent links are cleared when they are used; these are the ones that ran
  // out unused. A confirmation link's expiry stays behind, as the clock for
  // deleting a sign-up that never confirmed.
  await step(results, 'expired links', async () => {
    const [staffReset, readerReset, confirm] = await DB.batch([
      DB.prepare('UPDATE users SET reset_token = NULL, reset_expires = NULL WHERE reset_expires IS NOT NULL AND reset_expires < ?').bind(iso),
      DB.prepare('UPDATE reader_accounts SET reset_token = NULL, reset_expires = NULL WHERE reset_expires IS NOT NULL AND reset_expires < ?').bind(iso),
      DB.prepare('UPDATE reader_accounts SET verification_token = NULL WHERE verification_token IS NOT NULL AND verification_expires < ?').bind(iso),
    ]);
    return { staffReset: changes(staffReset), readerReset: changes(readerReset), confirm: changes(confirm) };
  });

  await step(results, 'unconfirmed sign-ups', async () => {
    const cutoff = new Date(now.getTime() - UNCONFIRMED_AFTER_EXPIRY_MS).toISOString();
    const { results: rows = [] } = await DB.prepare(
      `SELECT id FROM reader_accounts
       WHERE email_verified = 0 AND verification_expires IS NOT NULL AND verification_expires < ?
       LIMIT ${BATCH}`
    ).bind(cutoff).all();
    for (const { id } of rows) await deleteReaderAccount(DB, id);
    return { deleted: rows.length };
  });

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ maintenance: iso, ok: !failed.length, steps: results }));
  return results;
}
