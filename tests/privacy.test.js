import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy, parseEmbedHosts, embedHostsError, withSecurityHeaders, DEFAULT_EMBED_HOSTS, CSP_ENFORCED } from '../src/csp.js';
import { csvCell, readerExportCsv } from '../src/readers.js';
import { sha256Hex } from '../src/auth.js';
import { THROTTLE_KEEP_MS, UNCONFIRMED_AFTER_EXPIRY_MS } from '../src/maintenance.js';

test('the CSP allows only this site\'s scripts, and frames from the embed list', () => {
  const csp = contentSecurityPolicy(['www.youtube.com']);
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /script-src[^;]*(unsafe|\*|https:)/);
  assert.match(csp, /frame-src 'self' https:\/\/www\.youtube\.com;/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /font-src 'self';/);
  const print = contentSecurityPolicy([], { printView: true });
  assert.match(print, /frame-ancestors 'self'/);
  assert.match(print, /font-src 'self' data:;/);
});

test('every page gets the policy, report-only until it is enforced', () => {
  const res = withSecurityHeaders(new Response('x'), new URL('https://example.com/'), DEFAULT_EMBED_HOSTS);
  const name = CSP_ENFORCED ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  assert.match(res.headers.get(name), /frame-src 'self' https:\/\/www\.youtube\.com https:\/\/www\.youtube-nocookie\.com https:\/\/player\.vimeo\.com/);
  // A response with its own policy, such as a /media/ file, keeps it alone.
  const media = withSecurityHeaders(new Response('x', { headers: { 'Content-Security-Policy': "default-src 'none'; sandbox" } }), new URL('https://example.com/media/x.png'));
  assert.equal(media.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
  assert.equal(media.headers.get('Content-Security-Policy-Report-Only'), null);
});

test('the embed list holds plain host names only', () => {
  assert.equal(parseEmbedHosts(''), null);
  assert.deepEqual(parseEmbedHosts('www.YouTube.com\nplayer.vimeo.com, www.youtube.com'), ['www.youtube.com', 'player.vimeo.com']);
  assert.deepEqual(parseEmbedHosts("https://evil.example * 'unsafe-inline' a.b;c"), []);
  assert.equal(embedHostsError('www.youtube.com\nplayer.vimeo.com'), null);
  assert.match(embedHostsError('https://www.youtube.com/embed'), /plain site names/);
  assert.match(embedHostsError('*'), /plain site names/);
});

test('CSV cells that a spreadsheet would run are defused', () => {
  for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=x']) assert.ok(csvCell(v).replace(/^"/, '').startsWith("'"), v);
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a, "b"\nc'), '"a, ""b""\nc"');
  const csv = readerExportCsv({
    comments: [{ article: { title: 'T', url: 'https://example.com/posts/t' }, status: 'approved', created_at: '2026-01-01 00:00:00', edited_at: null, text: '=HYPERLINK("x")' }],
    replies: [],
  });
  assert.equal(csv.split('\r\n')[0], 'kind,article,link,status,created_at,edited_at,text');
  assert.match(csv, /,"'=HYPERLINK\(""x""\)"\r\n$/);
});

test('stored session ids and links are SHA-256 hex', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('the clean-up keeps an IP address for an hour at most', () => {
  // The job runs every 15 minutes, so a throttle row deleted 45 minutes after its
  // window began is gone within the hour; an unconfirmed sign-up goes seven days
  // after its 24-hour link was sent.
  assert.ok(THROTTLE_KEEP_MS + 15 * 60 * 1000 <= 60 * 60 * 1000);
  assert.equal(UNCONFIRMED_AFTER_EXPIRY_MS + 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000);
});
