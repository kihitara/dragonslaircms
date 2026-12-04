// Reader accounts: the one teardown every deletion goes through, and the
// counts the delete confirmation shows.
//
// An admin's delete, a reader's own delete and the scheduled clean-up of
// unconfirmed sign-ups all call deleteReaderAccount(), so the three can never
// drift apart.

import { commentToText } from './sanitize.js';

// What deleting a reader would remove and leave, for the confirmation page.
export async function readerDeletionCounts(DB, readerId) {
  const one = async (sql) => (await DB.prepare(sql).bind(readerId).first())?.n ?? 0;
  return {
    comments: await one('SELECT COUNT(*) AS n FROM comments WHERE reader_account_id = ?'),
    replies: await one('SELECT COUNT(*) AS n FROM comment_replies WHERE reader_account_id = ?'),
    subscribed: (await one('SELECT COUNT(*) AS n FROM blog_subscriptions WHERE reader_account_id = ?')) > 0,
  };
}

// Delete a reader account. Nobody else's words go with it: the reader's own
// comments and replies stay on the articles, shown without a name, because
// their reader_account_id is set to NULL (anonymous_name and anonymous_email
// are already empty on a reader's comments). Everything that was only the
// account's goes: sessions, the blog subscription, email preferences and the
// account's own log. Done in one batch, dependants first, so nothing is left
// half-deleted. Returns the counts from before the delete.
export async function deleteReaderAccount(DB, readerId) {
  const counts = await readerDeletionCounts(DB, readerId);
  await DB.batch([
    DB.prepare('UPDATE comments SET reader_account_id = NULL WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('UPDATE comment_replies SET reader_account_id = NULL WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM reader_sessions WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM blog_subscriptions WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM notification_preferences WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM reader_prefs WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM reader_activity_log WHERE reader_account_id = ?').bind(readerId),
    DB.prepare('DELETE FROM reader_accounts WHERE id = ?').bind(readerId),
  ]);
  return counts;
}

// ── Your data ────────────────────────────────────────────────────────────────

// A comment body as plain text, for the export. Rich (html) bodies go through
// the same conversion as the email snippets; plain ones are already text.
function bodyText(row) {
  if (row.body_format === 'removed') return '';
  return row.body_format === 'html' ? commentToText(row.body) : String(row.body || '');
}

// Everything the site holds about a reader, as one object: the account, the
// blog subscription, email and other preferences, every comment and reply with the
// article it is on, and the account's own log. `origin` builds article links.
export async function readerExport(DB, readerId, { origin, prefs }) {
  const account = await DB.prepare(
    'SELECT username, email, status, email_verified, created_at, last_login FROM reader_accounts WHERE id = ?'
  ).bind(readerId).first();
  const sub = await DB.prepare('SELECT created_at FROM blog_subscriptions WHERE reader_account_id = ?').bind(readerId).first();
  const rp = await DB.prepare('SELECT legal_seen FROM reader_prefs WHERE reader_account_id = ?').bind(readerId).first();
  const { results: comments = [] } = await DB.prepare(
    `SELECT c.id, c.body, c.body_format, c.status, c.created_at, c.edited_at, a.title AS article_title, a.slug AS article_slug
     FROM comments c JOIN articles a ON a.id = c.article_id
     WHERE c.reader_account_id = ? ORDER BY c.id`
  ).bind(readerId).all();
  const { results: replies = [] } = await DB.prepare(
    `SELECT r.id, r.comment_id, r.body, r.body_format, r.status, r.created_at, a.title AS article_title, a.slug AS article_slug
     FROM comment_replies r JOIN comments c ON c.id = r.comment_id JOIN articles a ON a.id = c.article_id
     WHERE r.reader_account_id = ? ORDER BY r.id`
  ).bind(readerId).all();
  const { results: log = [] } = await DB.prepare(
    'SELECT action, detail, created_at FROM reader_activity_log WHERE reader_account_id = ? ORDER BY id'
  ).bind(readerId).all();

  const article = (r) => ({ title: r.article_title, url: `${origin}/posts/${r.article_slug}` });
  return {
    exported_at: new Date().toISOString(),
    account: {
      username: account?.username ?? null,
      email: account?.email ?? null,
      status: account?.status ?? null,
      email_confirmed: !!account?.email_verified,
      created_at: account?.created_at ?? null,
      last_signed_in_at: account?.last_login ?? null,
    },
    blog_subscription: { subscribed: !!sub, since: sub?.created_at ?? null },
    email_preferences: prefs,
    // The date of the Terms and Privacy Policy last seen or agreed to.
    preferences: { legal_seen: rp?.legal_seen ?? null },
    comments: comments.map((c) => ({
      id: c.id, article: article(c), status: c.status, created_at: c.created_at, edited_at: c.edited_at,
      text: bodyText(c), ...(c.body_format === 'html' ? { html: c.body } : {}),
    })),
    replies: replies.map((r) => ({
      id: r.id, comment_id: r.comment_id, article: article(r), status: r.status, created_at: r.created_at,
      text: bodyText(r), ...(r.body_format === 'html' ? { html: r.body } : {}),
    })),
    account_log: log,
  };
}

// A spreadsheet runs a cell that starts with = + - or @ as a formula, so those
// are defused with a leading apostrophe. Tabs and carriage returns can start
// one too in some programs.
export function csvCell(value) {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// The human-readable half of the export: one row per comment and per reply.
export function readerExportCsv(data) {
  const head = ['kind', 'article', 'link', 'status', 'created_at', 'edited_at', 'text'];
  const rows = [
    ...data.comments.map((c) => ['comment', c.article.title, c.article.url, c.status, c.created_at, c.edited_at, c.text]),
    ...data.replies.map((r) => ['reply', r.article.title, r.article.url, r.status, r.created_at, '', r.text]),
  ];
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
