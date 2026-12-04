// DragonslairCMS — single Worker serving the public site, /admin, and /api.
// Static files in /public are served by the Workers assets binding before this
// code runs; everything else lands here. Public handlers return null to mean
// "not mine", falling through to the next candidate.

import { handleAdmin } from './routes/admin.js';
import { handleApi } from './routes/api.js';
import { handleReader } from './routes/reader.js';
import { handleMediaFile } from './routes/media.js';
import { handleDiscovery } from './routes/discovery.js';
import { handlePublicArticles } from './routes/public-articles.js';
import { runMaintenance } from './maintenance.js';
import { handlePublicPeople } from './routes/public-people.js';
import { handlePublicPage } from './routes/public-pages.js';
import { handleLegal } from './routes/legal.js';
import { handleSearch } from './routes/search.js';
import { defaultTokens, tokensToCss, surfacesToCss, fontFacesToCss } from './tokens.js';
import { getThemeTokens, getSiteConfig, getSiteSettings } from './db.js';
import { loadChrome } from './site.js';
import { resolveSessionSecrets } from './secrets.js';
import { siteUrlError, normaliseSiteUrl } from './site-url.js';
import { withSecurityHeaders, crossSiteRequest, handleCspReport, parseEmbedHosts, DEFAULT_EMBED_HOSTS } from './csp.js';
import { serverError } from './errors.js';
import { sitePage, escapeHtml, html } from './templates/base.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const state = {}; // route() leaves the resolved env here, for the embed list
    const res = await route(request, env, url, state);
    return withSecurityHeaders(res, url, state.renv?.EMBED_HOSTS ?? DEFAULT_EMBED_HOSTS);
  },

  // Cron Trigger (see triggers.crons in wrangler.jsonc): publishes scheduled
  // articles and clears out what isn't kept (src/maintenance.js), for the time
  // the run was meant for. Free-plan compatible.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      resolveEnv(env)
        .then((renv) => runMaintenance(renv, new Date(event.scheduledTime)))
        .catch((err) => console.error('[maintenance] run failed:', err?.stack || err))
    );
  },
};

async function route(request, env, url, state = {}) {
  const path = url.pathname;

  if (path === '/csp-report' && request.method === 'POST') return handleCspReport(request);

  // Anything that can change state must come from a page on this site, and
  // is refused before any handler runs.
  if (crossSiteRequest(request, url)) {
    return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  try {
    // Generated theme stylesheet: tokens + surfaces + @font-face from D1.
    if (path === '/theme.css') return await themeCss(env);

    // Public, read-only emoticon list for the comment editor's picker
    // (the admin list endpoint is behind auth).
    if (path === '/emoticons.json') return await emoticonsJson(env);

    // Resolve the admin-settable site URL / email-from and the session
    // secrets once per request, and hand every handler a copy of env carrying
    // the effective values, so the wrangler.jsonc vars become fallbacks
    // rather than the only source.
    const renv = await resolveEnv(env);
    state.renv = renv;

    if (path === '/admin' || path.startsWith('/admin/')) {
      return await handleAdmin(request, renv, url);
    }

    const candidates = [handleDiscovery, handleApi, handleReader, handleMediaFile, handleSearch, handlePublicArticles, handlePublicPeople, handleLegal, handlePublicPage];
    for (const handler of candidates) {
      const res = await handler(request, renv, url);
      if (res) return res;
    }

    return await notFound(request, renv, url);
  } catch (err) {
    console.error('Unhandled error:', request.method, path, err?.stack || err);
    return serverError();
  }
}

// Effective env: overlay the admin-settable site_url / email_from (site_settings)
// and the session secrets (minted into site_config when not supplied, see
// secrets.js) onto the wrangler vars, which act as fallbacks. Returns a
// per-request copy so the shared env object is never mutated (no cross-request
// bleed). SITE_URL is stripped of any trailing slash so `${SITE_URL}/path`
// never doubles up.
async function resolveEnv(env) {
  let s = {};
  try { s = await getSiteSettings(env.DB); } catch { s = {}; }
  // The site URL comes from the setting, or the wrangler var, and never from
  // the host a request arrived on: links in email are built from it, and a link
  // assembled from whatever host answered is a link that can be aimed somewhere
  // else. A stored value that fails the rule counts as unset. With no site URL,
  // email stays off (emailEnabled), and public pages' own absolute links
  // (canonicals, feed, sitemap, export) fall back to the request's origin
  // through publicOrigin() in site-url.js.
  const candidate = normaliseSiteUrl((s.site_url || '').trim() || env.SITE_URL || '');
  const siteUrl = siteUrlError(candidate) ? '' : candidate;
  const emailFrom = (s.email_from || '').trim() || env.SITE_EMAIL_FROM;
  const secrets = await resolveSessionSecrets(env);
  // The sites the "Embed / Code" block may frame, for the CSP's frame-src.
  const embedHosts = parseEmbedHosts(s.embed_hosts) ?? DEFAULT_EMBED_HOSTS;
  return { ...env, ...secrets, SITE_URL: siteUrl, SITE_EMAIL_FROM: emailFrom, EMBED_HOSTS: embedHosts };
}

async function themeCss(env) {
  const tokens = await getThemeTokens(env.DB, defaultTokens);
  const surfaces = await getSiteConfig(env.DB, 'surfaces', null);
  const fonts = await getSiteConfig(env.DB, 'fonts', null);
  const css = [fontFacesToCss(fonts), tokensToCss(tokens), surfacesToCss(surfaces)].join('\n');
  return new Response(css, {
    headers: {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': 'public, max-age=60', // theme edits show within a minute
    },
  });
}

async function emoticonsJson(env) {
  let emoticons = [];
  try {
    const { results } = await env.DB.prepare('SELECT slug, key, category FROM emoticons ORDER BY category, slug').all();
    emoticons = (results || []).map((r) => ({ slug: r.slug, url: '/' + r.key, category: r.category || 'Uncategorised' }));
  } catch { /* table may be absent → empty list */ }
  const categories = [...new Set(emoticons.map((e) => e.category))];
  return new Response(JSON.stringify({ emoticons, categories }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
  });
}

async function notFound(request, env, url) {
  const { settings, navItems, footer, reader } = await loadChrome(env, url, request);

  // The home page falls through to here only before a 'home' page exists.
  if (url.pathname === '/') {
    const content = `
      <section class="hero">
        <div class="container">
          <h1>${escapeHtml(settings.org_name || env.SITE_TITLE || 'My Site')}</h1>
          <p class="lede">${escapeHtml(settings.org_tagline || 'This site is being set up. Check back soon.')}</p>
        </div>
      </section>`;
    return html(sitePage({ env, title: '', nav: navItems, footer, siteSettings: settings, reader, content }));
  }

  const content = `
    <section class="section">
      <div class="container">
        <h1>Page not found</h1>
        <p class="muted">There's nothing at <code>${escapeHtml(url.pathname)}</code>.</p>
        <p><a class="btn" href="/">Back to home</a></p>
      </div>
    </section>`;
  return html(sitePage({ env, title: 'Not found', nav: navItems, footer, siteSettings: settings, reader, content }), { status: 404 });
}
