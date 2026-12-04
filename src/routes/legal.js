// GET /terms and GET /privacy, in the public shell with the article body
// styles. The text comes from src/legal.generated.js (see src/legal.js).

import { LEGAL_UPDATED, termsHtml, privacyHtml } from '../legal.generated.js';
import { sitePage, html } from '../templates/base.js';
import { loadChrome } from '../site.js';
import { publicOrigin } from '../site-url.js';

// GET /terms and GET /privacy. Returns null, so the path falls through to the
// ordinary 404, when this copy carries no text.
export async function handleLegal(request, env, url) {
  if (!LEGAL_UPDATED) return null;
  const path = url.pathname.replace(/\/$/, '');
  const page = { '/terms': { title: 'Terms of Use', body: termsHtml }, '/privacy': { title: 'Privacy Policy', body: privacyHtml } }[path];
  if (!page) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const { settings, navItems, footer, reader } = await loadChrome(env, url, request);
  const site = settings.org_name || env.SITE_TITLE || 'My Site';
  return html(sitePage({
    env,
    title: page.title,
    description: `The ${page.title} for ${site}.`,
    canonical: publicOrigin(env, url) + path,
    nav: navItems, footer, siteSettings: settings, reader,
    content: `<section class="section"><div class="container"><div class="prose legal-page">\n${page.body(site)}\n</div></div></section>`,
  }));
}
