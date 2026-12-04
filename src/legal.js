// The Terms of Use and Privacy Policy: the links to them and the notice readers
// get when the text changes. The pages themselves are src/routes/legal.js.
//
// The text lives in src/legal.generated.js, written by the Dragon's Lair legal
// repository's sync and never edited here. Each repo commits its own copy: this
// site's holds the text, and the public template's holds none, with
// LEGAL_UPDATED set to null. With null there are no pages, no links, no line on
// the sign-up form or in Settings, and no notice: every helper here takes the
// date as an argument (defaulting to the generated one) so tests can check both.
//
// A reader's "seen" date is in reader_prefs.legal_seen. Signing up stores the
// current date, because signing up agreed to that version; accounts from before
// have none, so each reader sees the notice once. Staff never see it: it is
// drawn only for a reader session, on public pages.

import { LEGAL_UPDATED } from './legal.generated.js';

export { LEGAL_UPDATED };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// "2026-12-04" as "4 December 2026", the same everywhere, whatever the
// machine's locale.
export function longDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

// Whether a reader who has seen `seen` (YYYY-MM-DD, or nothing) should be told
// about the current text. ISO dates compare correctly as strings.
export function needsLegalNotice(seen, updated = LEGAL_UPDATED) {
  return !!updated && (!seen || String(seen) < updated);
}

// Only ever a path on this site: anything else becomes the home page, so the
// Dismiss form can't be used to send somebody elsewhere.
export function safeNextPath(value) {
  const s = String(value || '');
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || /[\u0000-\u001f\u007f]/.test(s) || s.length > 2000) return '/';
  return s;
}

const escapeAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The footer's links, after the copyright.
export function legalFooterLinksHtml(updated = LEGAL_UPDATED) {
  if (!updated) return '';
  return `<span class="footer-legal"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></span>`;
}

// Under the sign-up form's button. No box to tick: creating the account agrees.
export function legalSignupLineHtml(updated = LEGAL_UPDATED) {
  if (!updated) return '';
  return `<p class="small muted legal-signup">By creating an account you agree to the <a href="/terms">Terms of Use</a> and the <a href="/privacy">Privacy Policy</a>.</p>`;
}

// At the top of the "Your data" section in a reader's Settings. `site` is
// escaped here.
export function legalSettingsLineHtml(site, updated = LEGAL_UPDATED) {
  if (!updated) return '';
  return `<p>What ${escapeAttr(site)} keeps, and why, is in the <a href="/privacy">Privacy Policy</a>.</p>`;
}

// The one-line notice, at the top of every public page for a reader who hasn't
// seen the current text. Dismiss works as a plain form; site.js sends it in
// the background and hides the notice instead, when script runs.
export function legalNoticeHtml(next, updated = LEGAL_UPDATED) {
  if (!updated) return '';
  return `<div class="container"><form class="notice legal-notice" role="status" method="post" action="/reader/legal/seen" data-legal-dismiss>
  <span>The <a href="/terms">Terms of Use</a> and <a href="/privacy">Privacy Policy</a> were updated on ${longDate(updated)}.</span>
  <input type="hidden" name="next" value="${escapeAttr(safeNextPath(next))}">
  <button class="btn btn-small btn-secondary" type="submit">Dismiss</button>
</form></div>`;
}

// The date a reader has seen, or null. `ok` is false when it couldn't be read,
// in which case no notice is shown rather than the page breaking.
export async function readLegalSeen(DB, readerId) {
  try {
    const row = await DB.prepare('SELECT legal_seen FROM reader_prefs WHERE reader_account_id = ?').bind(readerId).first();
    return { ok: true, seen: row?.legal_seen ?? null };
  } catch {
    return { ok: false, seen: null };
  }
}

// Records that a reader has seen (or, signing up, agreed to) `updated`.
export function legalSeenStmt(DB, readerId, updated = LEGAL_UPDATED) {
  return DB.prepare(
    `INSERT INTO reader_prefs (reader_account_id, legal_seen, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(reader_account_id) DO UPDATE SET legal_seen = excluded.legal_seen, updated_at = excluded.updated_at`
  ).bind(readerId, updated);
}
