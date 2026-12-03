// Security headers for every response the Worker makes, errors and redirects
// included. Static files get the same headers from public/_headers, because
// Workers Assets answers those before this code runs.
//
// The Content-Security-Policy allows scripts from this site only: there is no
// inline script anywhere, so no nonce is needed, and no third-party script can
// run. Frames may come from this site and from the embed list admins keep in
// Settings, which is how a YouTube video in the "Embed / Code" block still
// plays. It ships report-only for one release, so anything existing content
// loads from elsewhere shows up in the /csp-report log before an enforced
// policy breaks it; then CSP_ENFORCED goes true (localassets/legal-plan.md).
// A response that already sets one of these headers keeps its own value, which
// is how /media/ files carry their stricter sandboxing policy.

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// The PDF export prints a page by loading it in a hidden iframe on the same
// site (public/js/export-print.js), so those routes may be framed by this site
// and no other.
const PRINT_ROUTE = /^\/admin\/(pages|articles)\/\d+\/print$/;

export const CSP_ENFORCED = false;

// The sites the "Embed / Code" block may frame, until an admin changes the
// list in Settings.
export const DEFAULT_EMBED_HOSTS = ['www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com'];

const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// The embed list as stored (host names separated by spaces, commas or new
// lines), as an array of host names. Anything that isn't a plain host name is
// left out, so a stored value can never widen the policy beyond named hosts.
export function parseEmbedHosts(value) {
  if (value == null || String(value).trim() === '') return null; // unset: use the defaults
  return [...new Set(String(value).toLowerCase().split(/[\s,]+/).filter((h) => HOST.test(h)))];
}

// What is wrong with a typed embed list, or null.
export function embedHostsError(value) {
  const bad = String(value ?? '').toLowerCase().split(/[\s,]+/).filter((h) => h && !HOST.test(h));
  return bad.length
    ? `These aren't plain site names: ${bad.join(', ')}. Write just the name, such as www.youtube.com, with no https:// or path.`
    : null;
}

// `printView` is the PDF export's print page: it is framed by this site, and
// it carries its fonts inline as data: URIs so the document stands alone.
export function contentSecurityPolicy(embedHosts, { printView = false } = {}) {
  const frames = ["'self'", ...embedHosts.map((h) => `https://${h}`)].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    printView ? "font-src 'self' data:" : "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${frames}`,
    "form-action 'self'",
    `frame-ancestors ${printView ? "'self'" : "'none'"}`,
    "base-uri 'none'",
    "object-src 'none'",
    'report-uri /csp-report',
  ].join('; ');
}

export function withSecurityHeaders(response, url, embedHosts = DEFAULT_EMBED_HOSTS) {
  const res = new Response(response.body, response); // headers on fetched responses are immutable
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!res.headers.has(name)) res.headers.set(name, value);
  }
  const printView = PRINT_ROUTE.test(url.pathname);
  if (printView) res.headers.set('X-Frame-Options', 'SAMEORIGIN');
  if (!res.headers.has('Content-Security-Policy') && !res.headers.has('Content-Security-Policy-Report-Only')) {
    res.headers.set(CSP_ENFORCED ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only',
      contentSecurityPolicy(embedHosts, { printView }));
  }
  return res;
}

// POST /csp-report: a browser reporting something the policy blocked (or, in
// report-only mode, would have). One log line, nothing stored. Limited per
// isolate in memory rather than in D1, so no IP address is kept anywhere.
const REPORT_LIMIT = 60; // per isolate per minute
let reportWindow = { start: 0, count: 0 };

export async function handleCspReport(request, now = Date.now()) {
  if (now - reportWindow.start > 60000) reportWindow = { start: now, count: 0 };
  if (++reportWindow.count > REPORT_LIMIT) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
  if (Number(request.headers.get('Content-Length')) > 16384) return new Response(null, { status: 413 });
  try {
    const body = await request.json();
    const r = body['csp-report'] || (Array.isArray(body) ? body[0]?.body : body) || {};
    const path = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return String(u || '').slice(0, 200); } };
    console.log('[csp]', JSON.stringify({
      directive: r['effective-directive'] || r['violated-directive'] || r.effectiveDirective,
      blocked: path(r['blocked-uri'] || r.blockedURL),
      page: path(r['document-uri'] || r.documentURL),
    }));
  } catch { /* a malformed report is ignored */ }
  return new Response(null, { status: 204 });
}

// Every request that can change something has to come from a page on this
// site. SameSite=Lax cookies are not enough on their own: every app on the same
// registrable domain counts as the same site, so Lax would let a page in a
// sibling app post here. A missing Origin is allowed, because browsers send one
// on every cross-site POST; a request without one did not come from another
// site's page. `null`, an unparseable value or another host is refused.
export function crossSiteRequest(request, url) {
  if (request.method === 'GET' || request.method === 'HEAD') return false;
  if (url.pathname === '/csp-report') return false; // reports carry no state change
  const origin = request.headers.get('Origin');
  if (origin === null) return false;
  try {
    return new URL(origin).host !== url.host;
  } catch {
    return true; // includes the literal string "null"
  }
}
