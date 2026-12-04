// GENERATED FILE. Do not edit: it is overwritten.
//
// Built by the Dragon's Lair legal repository (scripts/sync.mjs) for an
// app listed in its apps.json with no text. Run "npm run sync -- dragonslaircms-public"
// there to write it again.
//
// termsHtml(site) and privacyHtml(site) give each page's body as HTML, with the
// site's name, from its settings, escaped and filled in. LEGAL_UPDATED is the
// date the text last changed, as YYYY-MM-DD, for the notice shown to people who
// have not seen the latest version. When it is null this copy carries no text,
// and the app serves no /terms or /privacy and shows no links to them.

export const LEGAL_UPDATED = null;

const TERMS = '';

const PRIVACY = '';

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fill = (html, site) => html.split('{{site}}').join(escapeHtml(site));

export const termsHtml = (site) => fill(TERMS, site);
export const privacyHtml = (site) => fill(PRIVACY, site);
