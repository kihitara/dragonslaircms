// Branding/Design + Settings admin sections:
//   /admin/branding    — theme token editor (colours light+dark, fonts, radius…)
//   /admin/palette     — surface palette designer (role → token, live preview)
//   /admin/fonts       — @font-face manager (R2 uploads + face list)
//   /admin/navigation  — site header menu (schema-driven config editor)
//   /admin/footer      — site footer (schema-driven config editor)
//   /admin/settings    — org / SEO / registration settings
//   /admin/emails      — email template overrides
// Every section requires publisher+. The /admin dispatcher routes each path
// prefix to the exported handler; handlers do their own sub-path/method routing.

import { roleAtLeast } from '../auth.js';
import { siteUrlError, normaliseSiteUrl } from '../site-url.js';
import { parseEmbedHosts, embedHostsError, DEFAULT_EMBED_HOSTS } from '../csp.js';
import {
  getThemeTokens, setThemeToken, deleteThemeToken,
  getSiteConfig, setSiteConfig, getSiteSettings, setSiteSetting, logActivity,
} from '../db.js';
import { adminPage, escapeHtml, escapeAttr, redirect, html, isSafeUrl, jsonScript, PAGE_DATA_SCRIPT } from '../templates/base.js';
import {
  defaultTokens, tokensToCss, isValidTokenValue, isValidFontFace,
  SURFACE_KEYS, SURFACE_LABELS, SURFACE_ROLES, defaultSurfaces,
} from '../tokens.js';
import {
  NAV_SCHEMA, NAV_DEFAULT, FOOTER_SCHEMA, FOOTER_DEFAULT, FONTS_SCHEMA, FONTS_DEFAULT,
} from '../config-schemas.js';
import { EMAIL_TEMPLATE_DEFAULTS } from '../email.js';
import { MEDIA_PICKER_HEAD } from './admin-media.js';

// ── Shared helpers ───────────────────────────────────────────────────────────

const BRANDING_CSS = '<link rel="stylesheet" href="/css/branding-admin.css">';
// Custom colour picker (swatch + popover) — the native <input type="color">
// is unusable on iOS, so colour fields are text inputs upgraded by this JS.
const COLOR_PICKER_HEAD = '<link rel="stylesheet" href="/css/color-picker.css"><script src="/js/color-picker.js" defer></script>';
const THEME_NOTE = 'Changes go live on the site within about a minute (/theme.css is cached for 60 seconds).';

const TOKEN_NAME = /^[a-z0-9_-]+$/i;
const HEX6 = /^#[0-9a-fA-F]{6}$/;

const slugify = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const backWith = (path, param, text) => `${path}?${param}=${encodeURIComponent(text)}`;

function requirePublisher(env, user, path) {
  if (roleAtLeast(user, 'publisher')) return null;
  return html(adminPage({
    env, user, title: 'Forbidden', path,
    content: '<h1>Forbidden</h1><p class="muted">This section needs the publisher role.</p>',
  }), { status: 403 });
}

// Flash-in-the-URL notices (?msg= / ?err=) — no session flash infrastructure.
function noticeHtml(url) {
  const err = url.searchParams.get('err');
  if (err) return `<div class="notice notice-error">${escapeHtml(err)}</div>`;
  const msg = url.searchParams.get('msg');
  if (msg) return `<div class="notice notice-green">${escapeHtml(msg)}</div>`;
  return '';
}

function notFoundPage(env, user, path) {
  return html(adminPage({
    env, user, title: 'Not found', path,
    content: `<h1>Not found</h1><p class="muted">No admin page at <code>${escapeHtml(path)}</code>.</p>`,
  }), { status: 404 });
}

// ── Branding: theme token editor ─────────────────────────────────────────────

const TOKEN_GROUPS = new Set(['color', 'color-dark', 'font', 'radius', 'size', 'weight']);
const WEIGHT_OPTIONS = [
  ['100', '100 — Thin'], ['200', '200 — Extra-light'], ['300', '300 — Light'],
  ['400', '400 — Regular'], ['500', '500 — Medium'], ['600', '600 — Semibold'],
  ['700', '700 — Bold'], ['800', '800 — Extra-bold'], ['900', '900 — Black'],
];

export async function handleBranding(request, env, url, user) {
  const gate = requirePublisher(env, user, '/admin/branding'); if (gate) return gate;
  const path = url.pathname.replace(/\/$/, '');

  if (request.method === 'POST') {
    if (path === '/admin/branding') return saveBranding(request, env, user);
    if (path === '/admin/branding/reset') return resetBrandingToken(request, env, user);
    if (path === '/admin/branding/delete') return deleteBrandingColor(request, env, user);
    return redirect('/admin/branding');
  }
  if (path !== '/admin/branding') return notFoundPage(env, user, path);

  const tokens = await getThemeTokens(env.DB, defaultTokens);

  // Colour fields: 6-digit hex values get the custom picker (a .color-field
  // text input that /js/color-picker.js pairs with a swatch button + popover);
  // other values (rgb()/named) stay plain text inputs, still editable.
  const colorInput = (grp, name, value) => HEX6.test(value || '')
    ? `<input type="text" class="color-field" name="token:${grp}:${escapeAttr(name)}" value="${escapeAttr(value)}" spellcheck="false">`
    : `<input type="text" name="token:${grp}:${escapeAttr(name)}" value="${escapeAttr(value || '')}">`;
  const resetBtn = (grp, name) =>
    `<button class="btn btn-secondary btn-small" type="submit" formaction="/admin/branding/reset" name="target" value="${escapeAttr(`${grp}:${name}`)}" title="Discard the saved value and return to the built-in default (unsaved edits above are not kept)">Reset</button>`;

  // Seed colour names in their defined order, custom ones appended.
  const seedColors = Object.keys(defaultTokens.color);
  const allColors = new Set([...seedColors, ...Object.keys(tokens.color || {}), ...Object.keys(tokens['color-dark'] || {})]);
  const colorNames = [...seedColors, ...[...allColors].filter((n) => !seedColors.includes(n)).sort()];

  const colorRows = colorNames.map((name) => `
      <tr>
        <td class="cell-main"><code>${escapeHtml(name)}</code></td>
        <td data-label="Light theme">${colorInput('color', name, tokens.color?.[name] ?? '')}</td>
        <td data-label="Dark theme">${colorInput('color-dark', name, tokens['color-dark']?.[name] ?? '')}</td>
        <td class="row-actions">${seedColors.includes(name)
          ? resetBtn('color', name)
          : `<button class="btn btn-danger btn-small" type="submit" formaction="/admin/branding/delete" name="target" value="${escapeAttr(name)}" title="Remove this custom colour from both themes">Delete</button>`}</td>
      </tr>`).join('');

  // Non-colour groups render as name/value/reset rows; weight gets a select.
  const tokenGroup = (grp, heading, hint) => {
    const defaults = defaultTokens[grp] || {};
    const names = [...new Set([...Object.keys(defaults), ...Object.keys(tokens[grp] || {})])];
    if (!names.length) return '';
    const rows = names.map((name) => {
      const value = tokens[grp]?.[name] ?? '';
      const input = grp === 'weight'
        ? `<select name="token:weight:${escapeAttr(name)}">${WEIGHT_OPTIONS.map(([v, l]) =>
            `<option value="${v}"${String(value || '700') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`
        : `<input type="text" name="token:${grp}:${escapeAttr(name)}" value="${escapeAttr(value)}">`;
      return `
      <tr>
        <td class="cell-main"><code>${escapeHtml(name)}</code></td>
        <td data-label="Value">${input}</td>
        <td class="row-actions">${Object.prototype.hasOwnProperty.call(defaults, name) ? resetBtn(grp, name) : ''}</td>
      </tr>`;
    }).join('');
    return `
      <div class="token-group">
        <h3>${escapeHtml(heading)}</h3>
        ${hint ? `<p class="muted small">${hint}</p>` : ''}
        <table class="admin-table token-table cards"><tbody>${rows}</tbody></table>
      </div>`;
  };

  const section = (title, body, open = false) => `
      <details class="branding-section"${open ? ' open' : ''}>
        <summary>${escapeHtml(title)}</summary>
        <div class="branding-section-body">${body}</div>
      </details>`;

  const coloursBody = `
        <p class="muted small">Each colour has a light-theme value and a dark-theme override (same name, flipped value).</p>
        <table class="admin-table token-table cards">
          <thead><tr><th>Token</th><th>Light theme</th><th>Dark theme</th><th></th></tr></thead>
          <tbody>${colorRows}</tbody>
        </table>
        <div class="token-group">
          <h3>Add a colour</h3>
          <p class="muted small">Custom colours join both themes and become pickable in the Palette designer.</p>
          <div class="addrow">
            <input type="text" name="newColorName" placeholder="e.g. highlight">
            <label>Light <input type="text" class="color-field" name="newColorLight" value="#42DADA" spellcheck="false"></label>
            <label>Dark <input type="text" class="color-field" name="newColorDark" value="#2A8F8F" spellcheck="false"></label>
          </div>
        </div>`;

  const typographyBody =
    tokenGroup('font', 'Fonts', `CSS font stacks. To use an uploaded font, put its family name first (e.g. <code>'MyDisplayFont', system-ui, sans-serif</code>) and add the file under <a href="/admin/fonts">Fonts</a>.`)
    + tokenGroup('weight', 'Headings', 'Font weight for headings site-wide — pick one your chosen font actually includes.');

  const sizesBody =
    tokenGroup('radius', 'Corner radius', '')
    + tokenGroup('size', 'Sizes', '');

  const content = `
    <div class="page-head"><h1>Branding</h1></div>
    ${noticeHtml(url)}
    <p class="muted">Design tokens drive every colour, font and radius on the site — components only ever
      use <code>var(--color-…)</code>, so editing a token re-themes everything. ${escapeHtml(THEME_NOTE)}</p>
    <form method="post" action="/admin/branding">
      ${section('Colours', coloursBody, true)}
      ${section('Typography', typographyBody)}
      ${section('Sizes', sizesBody)}
      <div class="form-actions">
        <button class="btn" type="submit">Save theme</button>
        <span class="muted small">${escapeHtml(THEME_NOTE)}</span>
      </div>
    </form>`;

  return html(adminPage({ env, user, title: 'Branding', path, content, extraHead: BRANDING_CSS + COLOR_PICKER_HEAD }));
}

async function saveBranding(request, env, user) {
  const DB = env.DB;
  const form = await request.formData();
  // Every value is checked before anything is written; one bad value means
  // nothing is saved, and the message names it.
  const writes = [];
  const bad = [];
  for (const [field, value] of form.entries()) {
    const m = field.match(/^token:([^:]+):(.+)$/);
    if (!m || !TOKEN_GROUPS.has(m[1]) || !TOKEN_NAME.test(m[2])) continue;
    const v = String(value).trim();
    if (!v) continue; // empty = leave alone; use Reset to revert
    if (isValidTokenValue(m[1], v)) writes.push([m[1], m[2], v]);
    else bad.push(`${m[1]} ${m[2]}`);
  }
  const newName = slugify(form.get('newColorName'));
  if (newName) {
    const light = String(form.get('newColorLight') || '').trim() || '#888888';
    const dark = String(form.get('newColorDark') || '').trim() || light;
    if (isValidTokenValue('color', light) && isValidTokenValue('color-dark', dark)) {
      writes.push(['color', newName, light], ['color-dark', newName, dark]);
    } else {
      bad.push(`new colour ${newName}`);
    }
  }
  if (bad.length) {
    return redirect(backWith('/admin/branding', 'err',
      `Nothing was saved. These values aren't valid for their kind: ${bad.join(', ')}. Colours are hex, rgb(), hsl() or a colour name; sizes are lengths such as 1100px or 1.5rem; fonts are a list of family names.`));
  }
  await Promise.all(writes.map(([grp, name, v]) => setThemeToken(DB, grp, name, v)));
  await logActivity(DB, user, 'updated', 'branding', 'design tokens');
  return redirect(backWith('/admin/branding', 'msg', 'Theme saved. ' + THEME_NOTE));
}

// Reset = delete the DB row(s); getThemeTokens overlays rows on the code
// defaults, so a missing row falls straight back to src/tokens.js.
async function resetBrandingToken(request, env, user) {
  const form = await request.formData();
  const [grp, name] = String(form.get('target') || '').split(':');
  if (!TOKEN_GROUPS.has(grp) || !TOKEN_NAME.test(name || '')) return redirect('/admin/branding');
  await deleteThemeToken(env.DB, grp, name);
  if (grp === 'color') await deleteThemeToken(env.DB, 'color-dark', name); // colour resets cover both themes
  await logActivity(env.DB, user, 'reset', 'branding', `${grp}/${name}`);
  return redirect(backWith('/admin/branding', 'msg', `Reset ${grp}/${name} to its default.`));
}

async function deleteBrandingColor(request, env, user) {
  const form = await request.formData();
  const name = String(form.get('target') || '');
  if (!TOKEN_NAME.test(name)) return redirect('/admin/branding');
  if (Object.prototype.hasOwnProperty.call(defaultTokens.color, name)) {
    return redirect(backWith('/admin/branding', 'err', 'Built-in colours cannot be deleted — use Reset instead.'));
  }
  await deleteThemeToken(env.DB, 'color', name);
  await deleteThemeToken(env.DB, 'color-dark', name);
  await logActivity(env.DB, user, 'deleted', 'branding', `colour ${name}`);
  return redirect(backWith('/admin/branding', 'msg', `Deleted custom colour "${name}".`));
}

// ── Palette: surface designer ────────────────────────────────────────────────

// Sample markup recoloured by each surface's --c-* variables in the preview.
const PALETTE_SAMPLE = `
<h3 class="ppb-h">Heading sample</h3>
<p class="ppb-text">Body copy with a <a class="ppb-link">link</a>, <span class="ppb-subtle">subtle text</span> and a <span class="ppb-feature">feature accent</span>.</p>
<div class="ppb-grid">
  <div class="ppb-card"><div class="ppb-h">Feature card</div><p class="ppb-subtle">Short description.</p></div>
  <div class="ppb-card"><div class="ppb-stat">98%</div><div class="ppb-subtle">Stat label</div></div>
</div>
<div>
  <div class="ppb-tabs"><button type="button" class="ppb-tab ppb-tab-on" data-pptab="0">First tab</button><button type="button" class="ppb-tab" data-pptab="1">Second tab</button></div>
  <p class="ppb-text" data-pppanel="0">First tab panel content.</p>
  <p class="ppb-text" data-pppanel="1" hidden>Second tab panel content.</p>
</div>
<div class="ppb-tablewrap"><table class="ppb-table"><thead><tr><th>Column A</th><th>Column B</th></tr></thead><tbody><tr><td>Value one</td><td>Value two</td></tr></tbody></table></div>
<details class="ppb-faq-item" open><summary class="ppb-faq-q"><span>A question?</span><span class="ppb-faq-plus ppb-feature">+</span></summary><p class="ppb-subtle ppb-faq-a">The answer shows here when opened.</p></details>
<div class="ppb-cta"><div class="ppb-h">Ready to start?</div><span class="ppb-btn">Button</span> <span class="ppb-btn-secondary">Secondary</span></div>`;

const surfaceLabel = (key, stored) =>
  SURFACE_LABELS[key] || (stored[key] && typeof stored[key].label === 'string' && stored[key].label) || key;

export async function handlePalette(request, env, url, user) {
  const gate = requirePublisher(env, user, '/admin/palette'); if (gate) return gate;
  const path = url.pathname.replace(/\/$/, '');
  const DB = env.DB;

  if (request.method === 'POST') {
    if (path === '/admin/palette') return savePalette(request, env, user);
    if (path === '/admin/palette/add') return addSurface(request, env, user);
    if (path === '/admin/palette/delete') return deleteSurface(request, env, user);
    return redirect('/admin/palette');
  }
  if (path !== '/admin/palette') return notFoundPage(env, user, path);

  const tokens = await getThemeTokens(DB, defaultTokens);
  const stored = (await getSiteConfig(DB, 'surfaces', {})) || {};
  const customKeys = Object.keys(stored).filter((k) => !SURFACE_KEYS.includes(k)).sort();
  const keys = [...SURFACE_KEYS, ...customKeys];

  // Full role map per surface for the editor (stored values over defaults);
  // labels never round-trip through the client, they're re-attached on save.
  const config = {};
  for (const key of keys) {
    const fallback = defaultSurfaces[key] || defaultSurfaces.default;
    const s = stored[key] || {};
    const roles = {};
    for (const [rk] of SURFACE_ROLES) {
      roles[rk] = (typeof s[rk] === 'string' && s[rk]) ? s[rk] : fallback[rk];
    }
    config[key] = roles;
  }
  const surfaces = keys.map((k) => [k, surfaceLabel(k, stored)]);
  const paletteTokens = Object.keys(tokens.color || {});

  const customList = customKeys.length
    ? customKeys.map((k) => `
        <form method="post" action="/admin/palette/delete" style="display:inline-flex;align-items:center;gap:.5rem;margin-right:1.2rem">
          <code>surface-${escapeHtml(k)}</code>
          <button class="btn btn-danger btn-small" type="submit" name="key" value="${escapeAttr(k)}">Delete</button>
        </form>`).join('')
    : '<p class="muted small">No custom surfaces yet.</p>';

  const content = `
    <div class="page-head"><h1>Palette</h1></div>
    ${noticeHtml(url)}
    <p class="muted">Each surface maps colour roles to theme tokens; blocks pick a surface and every
      component on it recolours. Because the underlying tokens flip in dark mode, surfaces adapt
      automatically. ${escapeHtml(THEME_NOTE)}</p>
    <form method="post" action="/admin/palette">
      <div id="palette-editor"></div>
      <input type="hidden" name="config" id="config-json" value="${escapeAttr(JSON.stringify(config))}">
      <div class="form-actions">
        <button class="btn" type="submit">Save palettes</button>
        <span class="muted small">${escapeHtml(THEME_NOTE)}</span>
      </div>
    </form>
    <div class="card" style="margin-top:1.6rem">
      <h2>Custom surfaces</h2>
      <p class="muted small">A custom surface becomes a <code>surface-&lt;key&gt;</code> class, and joins the
        background menus on page blocks and an article's hero. New surfaces start as a copy of Default (page).</p>
      ${customList}
      <form method="post" action="/admin/palette/add" class="addrow" style="margin-top:.8rem">
        <input type="text" name="name" placeholder="e.g. Highlight" required>
        <button class="btn btn-small" type="submit">Add surface</button>
      </form>
    </div>
    ${jsonScript('__CONFIG', config)}
    ${jsonScript('__PALETTE_SURFACES', surfaces)}
    ${jsonScript('__PALETTE_ROLES', SURFACE_ROLES)}
    ${jsonScript('__PALETTE_TOKENS', paletteTokens)}
    ${jsonScript('__PALETTE_SAMPLE', PALETTE_SAMPLE)}
    ${PAGE_DATA_SCRIPT}
    <script src="/js/palette-editor.js"></script>`;

  // Inject the live token CSS so swatches/previews are exact even while
  // /theme.css is still serving its cached (up to 60 s old) copy.
  const extraHead = `${BRANDING_CSS}<style>${tokensToCss(tokens)}</style>`;
  return html(adminPage({ env, user, title: 'Palette', path, content, extraHead }));
}

async function savePalette(request, env, user) {
  const DB = env.DB;
  const form = await request.formData();
  let parsed;
  try {
    parsed = JSON.parse(String(form.get('config') || '{}'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
  } catch {
    return redirect(backWith('/admin/palette', 'err', "The palette couldn't be read, so nothing was saved. Reload the page and try again."));
  }
  const prev = (await getSiteConfig(DB, 'surfaces', {})) || {};
  const roleKeys = SURFACE_ROLES.map(([rk]) => rk);
  const clean = {};
  for (const [key, roles] of Object.entries(parsed)) {
    if (!/^[a-z0-9-]+$/.test(key) || !roles || typeof roles !== 'object') continue;
    const out = {};
    for (const rk of roleKeys) {
      if (typeof roles[rk] === 'string' && TOKEN_NAME.test(roles[rk])) out[rk] = roles[rk];
    }
    // Keep the custom surface's display label (server-side only).
    if (prev[key] && typeof prev[key].label === 'string') out.label = prev[key].label;
    clean[key] = out;
  }
  await setSiteConfig(DB, 'surfaces', clean);
  await logActivity(DB, user, 'updated', 'palette', 'surface palettes');
  return redirect(backWith('/admin/palette', 'msg', 'Palettes saved. ' + THEME_NOTE));
}

async function addSurface(request, env, user) {
  const DB = env.DB;
  const form = await request.formData();
  const name = String(form.get('name') || '').trim();
  const key = slugify(name);
  if (!key) return redirect(backWith('/admin/palette', 'err', 'Enter a surface name.'));
  const stored = (await getSiteConfig(DB, 'surfaces', {})) || {};
  if (SURFACE_KEYS.includes(key) || stored[key]) {
    return redirect(backWith('/admin/palette', 'err', `A surface called "${key}" already exists.`));
  }
  stored[key] = { label: name, ...defaultSurfaces.default };
  await setSiteConfig(DB, 'surfaces', stored);
  await logActivity(DB, user, 'created', 'palette', `surface ${key}`);
  return redirect(backWith('/admin/palette', 'msg', `Surface "${key}" added — set its colours below and Save.`));
}

async function deleteSurface(request, env, user) {
  const DB = env.DB;
  const form = await request.formData();
  const key = String(form.get('key') || '');
  if (SURFACE_KEYS.includes(key)) {
    return redirect(backWith('/admin/palette', 'err', 'Built-in surfaces cannot be deleted.'));
  }
  const stored = (await getSiteConfig(DB, 'surfaces', {})) || {};
  if (stored[key]) {
    delete stored[key];
    await setSiteConfig(DB, 'surfaces', stored);
    await logActivity(env.DB, user, 'deleted', 'palette', `surface ${key}`);
  }
  return redirect(backWith('/admin/palette', 'msg', `Surface "${key}" deleted.`));
}

// ── Schema-driven config sections (Navigation / Footer / Fonts) ──────────────

function renderConfigEditorPage({ env, user, url, path, title, intro, schema, config, extraCards = '' }) {
  const content = `
    <div class="page-head"><h1>${escapeHtml(title)}</h1></div>
    ${noticeHtml(url)}
    <p class="muted">${intro}</p>
    ${extraCards}
    <form method="post" action="${escapeAttr(path)}">
      <div id="config-editor"></div>
      <input type="hidden" name="config" id="config-json" value="${escapeAttr(JSON.stringify(config))}">
      <div class="form-actions"><button class="btn" type="submit">Save</button></div>
    </form>
    ${jsonScript('__SCHEMA', schema)}${jsonScript('__CONFIG', config)}${PAGE_DATA_SCRIPT}
    <script src="/js/config-editor.js"></script>`;
  // MEDIA_PICKER_HEAD: config-editor marks media-type fields with data-media,
  // which window.MEDIA turns into URL + Browse combos.
  return html(adminPage({ env, user, title, path, content, extraHead: BRANDING_CSS + MEDIA_PICKER_HEAD }));
}

// Parse the posted #config-json; returns { ok, value | error }.
async function parsePostedConfig(request) {
  const form = await request.formData();
  try {
    const parsed = JSON.parse(String(form.get('config') || '{}'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return { ok: true, value: parsed, form };
  } catch {
    return { ok: false, form };
  }
}

// Navigation and footer: check the shape the templates read, so a malformed
// save can't break every public page, and that every link is a safe target.
// Returns a sentence describing the problem, or null.
const isText = (v) => v === undefined || v === null || typeof v === 'string';
function navConfigError(value) {
  const items = value.items;
  if (items !== undefined && !Array.isArray(items)) return 'The menu items must be a list.';
  for (const item of items || []) {
    if (!item || typeof item !== 'object' || !isText(item.label) || !isText(item.href)) return 'Each menu item needs a label and a link.';
    if (!isSafeUrl(item.href)) return `The link for "${item.label || 'an item'}" isn't allowed. Use a path on this site, an https:// address, mailto: or tel:.`;
    if (item.children !== undefined && !Array.isArray(item.children)) return 'Child links must be a list.';
    for (const c of item.children || []) {
      if (!c || typeof c !== 'object' || !isText(c.label) || !isText(c.href)) return 'Each child link needs a label and a link.';
      if (!isSafeUrl(c.href)) return `The link for "${c.label || 'a child item'}" isn't allowed. Use a path on this site, an https:// address, mailto: or tel:.`;
    }
  }
  return null;
}
function footerConfigError(value) {
  const cols = value.columns;
  if (cols !== undefined && !Array.isArray(cols)) return 'The footer columns must be a list.';
  for (const col of cols || []) {
    if (!col || typeof col !== 'object' || !isText(col.title)) return 'Each footer column needs a title.';
    if (col.links !== undefined && !Array.isArray(col.links)) return 'Footer links must be a list.';
    for (const l of col.links || []) {
      if (!l || typeof l !== 'object' || !isText(l.label) || !isText(l.href)) return 'Each footer link needs a label and a link.';
      if (!isSafeUrl(l.href)) return `The link for "${l.label || 'a footer link'}" isn't allowed. Use a path on this site, an https:// address, mailto: or tel:.`;
    }
  }
  return null;
}
const CONFIG_CHECKS = { nav: navConfigError, footer: footerConfigError };

async function configSection(request, env, url, user, { path, key, schema, fallback, title, intro, savedNote }) {
  const gate = requirePublisher(env, user, path); if (gate) return gate;
  const current = url.pathname.replace(/\/$/, '');
  if (current !== path) return notFoundPage(env, user, current);

  if (request.method === 'POST') {
    const parsed = await parsePostedConfig(request);
    if (!parsed.ok) return redirect(backWith(path, 'err', `The ${title.toLowerCase()} settings couldn't be read, so nothing was saved. Reload the page and try again.`));
    const problem = CONFIG_CHECKS[key]?.(parsed.value);
    if (problem) return redirect(backWith(path, 'err', `Nothing was saved. ${problem}`));
    await setSiteConfig(env.DB, key, parsed.value);
    await logActivity(env.DB, user, 'updated', key, title);
    return redirect(backWith(path, 'msg', `${title} saved. ${savedNote}`));
  }

  const config = (await getSiteConfig(env.DB, key, fallback)) || fallback;
  return renderConfigEditorPage({ env, user, url, path, title, intro, schema, config });
}

export function handleNavigation(request, env, url, user) {
  return configSection(request, env, url, user, {
    path: '/admin/navigation', key: 'nav', schema: NAV_SCHEMA, fallback: NAV_DEFAULT,
    title: 'Navigation',
    intro: 'The site header menu. Each item links directly; add child links for a one-level dropdown.',
    savedNote: 'Changes are live immediately.',
  });
}

export function handleFooter(request, env, url, user) {
  return configSection(request, env, url, user, {
    path: '/admin/footer', key: 'footer', schema: FOOTER_SCHEMA, fallback: FOOTER_DEFAULT,
    title: 'Footer',
    intro: 'The site footer: link columns and the bottom-bar note.',
    savedNote: 'Changes are live immediately.',
  });
}

// ── Fonts: face list + R2 upload ─────────────────────────────────────────────

// ext → both the R2 content type and the @font-face format() in tokens.js.
const FONT_TYPES = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };

export async function handleFonts(request, env, url, user) {
  const gate = requirePublisher(env, user, '/admin/fonts'); if (gate) return gate;
  const path = url.pathname.replace(/\/$/, '');
  const DB = env.DB;

  if (request.method === 'POST') {
    if (path === '/admin/fonts/upload') return uploadFont(request, env, user);
    if (path === '/admin/fonts') {
      const parsed = await parsePostedConfig(request);
      if (!parsed.ok) return redirect(backWith('/admin/fonts', 'err', "The font settings couldn't be read, so nothing was saved. Reload the page and try again."));
      // Normalise to { faces: [{ family, file, weight, style }] } — the shape
      // fontFacesToCss consumes (it skips faces missing family or file).
      const faces = (Array.isArray(parsed.value.faces) ? parsed.value.faces : [])
        .filter((f) => f && typeof f === 'object')
        .map((f) => ({
          family: String(f.family || '').trim(),
          file: String(f.file || '').trim(),
          weight: String(f.weight || '').trim() || '400',
          style: f.style === 'italic' ? 'italic' : 'normal',
        }));
      // A face is written into /theme.css, so each one is checked before any is saved.
      const badFace = faces.find((f) => !isValidFontFace(f));
      if (badFace) {
        return redirect(backWith('/admin/fonts', 'err',
          `Nothing was saved. "${badFace.family || 'A face'}" isn't valid: family names use letters, numbers, spaces, hyphens and underscores; the file must be a font uploaded here; the weight is a number such as 400, or a range such as 100 900 for a variable font.`));
      }
      await setSiteConfig(DB, 'fonts', { faces });
      await logActivity(DB, user, 'updated', 'fonts', 'font faces');
      return redirect(backWith('/admin/fonts', 'msg', `Fonts saved. ${THEME_NOTE}`));
    }
    return redirect('/admin/fonts');
  }
  if (path !== '/admin/fonts') return notFoundPage(env, user, path);

  const uploadCard = `
    <div class="card" style="margin-bottom:1.4rem">
      <h2>Upload a font file</h2>
      <p class="muted small">Stored in media under <code>media/fonts/</code> and added to the face list below
        automatically. Add one face per weight/style you need.</p>
      <form method="post" action="/admin/fonts/upload" enctype="multipart/form-data" class="upload-row">
        <div class="field grow"><label for="font-file">Font file (.woff2 recommended)</label>
          <input type="file" id="font-file" name="file" accept=".woff2,.woff,.ttf,.otf" required></div>
        <div class="field"><label for="font-family">Family name</label>
          <input type="text" id="font-family" name="family" placeholder="e.g. MyDisplayFont"></div>
        <div class="field"><label for="font-weight">Weight</label>
          <input type="text" id="font-weight" name="weight" value="400"></div>
        <div class="field"><label for="font-style">Style</label>
          <select id="font-style" name="style"><option value="normal">Normal</option><option value="italic">Italic</option></select></div>
        <button class="btn" type="submit">Upload</button>
      </form>
    </div>`;

  const config = (await getSiteConfig(DB, 'fonts', FONTS_DEFAULT)) || FONTS_DEFAULT;
  return renderConfigEditorPage({
    env, user, url, path: '/admin/fonts', title: 'Fonts',
    intro: `Font faces become <code>@font-face</code> rules in /theme.css, so a custom family named in
      <a href="/admin/branding">Branding</a> actually loads. Each face's family name must match the one
      used in the Branding font stack. ${escapeHtml(THEME_NOTE)}`,
    schema: FONTS_SCHEMA, config, extraCards: uploadCard,
  });
}

async function uploadFont(request, env, user) {
  const DB = env.DB;
  if (!env.MEDIA) {
    return redirect(backWith('/admin/fonts', 'err', 'No media bucket is configured, so fonts cannot be uploaded. Bind an R2 bucket as MEDIA in wrangler.jsonc.'));
  }
  const form = await request.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.name) {
    return redirect(backWith('/admin/fonts', 'err', 'Choose a font file to upload.'));
  }
  const safe = String(file.name).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
  const ext = safe.split('.').pop();
  if (!FONT_TYPES[ext]) {
    return redirect(backWith('/admin/fonts', 'err', 'Unsupported file type — use .woff2, .woff, .ttf or .otf.'));
  }
  const face = {
    family: String(form.get('family') || '').trim() || safe.replace(/\.[^.]+$/, ''),
    file: `/media/fonts/${safe}`,
    weight: String(form.get('weight') || '').trim() || '400',
    style: form.get('style') === 'italic' ? 'italic' : 'normal',
  };
  if (!isValidFontFace(face)) {
    return redirect(backWith('/admin/fonts', 'err',
      'The font was not uploaded. Family names use letters, numbers, spaces, hyphens and underscores, and the weight is a number such as 400, or a range such as 100 900 for a variable font.'));
  }
  // Bytes live in R2; the media route serves them back at /media/<key>, and it
  // only serves keys under media/ — so the key has to carry that prefix.
  await env.MEDIA.put(`media/fonts/${safe}`, await file.arrayBuffer(), {
    httpMetadata: { contentType: FONT_TYPES[ext] },
  });

  const config = (await getSiteConfig(DB, 'fonts', FONTS_DEFAULT)) || FONTS_DEFAULT;
  const faces = Array.isArray(config.faces) ? config.faces : [];
  faces.push(face);
  await setSiteConfig(DB, 'fonts', { faces });
  await logActivity(DB, user, 'uploaded', 'fonts', safe);
  return redirect(backWith('/admin/fonts', 'msg',
    `Uploaded ${safe} and added a face for it. Check its family name matches the Branding font stack. ${THEME_NOTE}`));
}

// ── Settings ─────────────────────────────────────────────────────────────────

// Settings only an admin may change: where reset links point, and which other
// sites the page may frame.
const ADMIN_ONLY_SETTINGS = new Set(['site_url', 'embed_hosts']);
const TEXT_SETTINGS = [
  ['org_name', 'Organisation name', 'text', 'Shown in the header, footer, admin and page titles.'],
  ['org_tagline', 'Tagline', 'text', 'Short line shown on the home page and in the footer.'],
  ['site_url', 'Site URL (canonical)', 'text', 'The public address of the site, e.g. https://example.com, with nothing after the name. Used for canonical links, the RSS feed, the sitemap and every link in an email. Email stays off until this is set. Only an admin can change it, because it decides where password-reset links point.'],
  ['email_from', 'Email “From” address', 'text', 'The address outgoing email is sent from, e.g. My Site <hello@example.com>. Must be an allowed sender set up in Cloudflare Email Routing. Falls back to SITE_EMAIL_FROM in wrangler.jsonc.'],
  ['logo_url', 'Logo / favicon image', 'media', 'Shown in the site header, the admin, and as the browser tab icon. Defaults to the bundled icon. A square SVG or PNG works best.'],
  ['seo_title_template', 'SEO title template', 'text', 'Optional — how page titles are composed, e.g. "%s — My Site" or "%s | My Site".'],
  ['seo_description', 'Default SEO description', 'textarea', 'Used when a page has no description of its own.'],
  ['og_image_url', 'Default share image URL', 'media', 'Open Graph image used when a page has no share image.'],  ['embed_hosts', 'Sites the Embed block may show', 'textarea', 'One site name per line, such as www.youtube.com. Only these sites can appear in an "Embed / Code" block, and only as a frame: pasted scripts never run. Each one sees the IP address of anybody who opens a page that embeds it. Only an admin can change this list.'],
];
// Select settings: [key, label, options([value,label]), hint, group, default].
const SELECT_SETTINGS = [
  ['home_mode', 'Home page', [['page', 'Static “home” page'], ['feed', 'Article feed (blog)']],
    'What the site root (/) serves. “Static home page” renders the page with slug “home” (the default). “Article feed” shows your latest posts with a Browse sidebar — ideal for a blog. An existing “home” page stays published and reachable at /home either way; unpublish it from Pages if you don’t want it live.', 'Home page', 'page'],
  ['gallery_layout_default', 'Default gallery layout', [['grid', 'Grid'], ['carousel', 'Carousel']],
    'The layout preset when you insert a gallery into an article. Each gallery can still be switched individually.', 'Galleries', 'grid'],
];
// Toggles default ON when the row is absent. Fourth element groups them into
// fieldsets.
const TOGGLE_SETTINGS = [
  ['email_enabled', 'Send outgoing email', 'Sending email needs the send_email binding in wrangler.jsonc plus a domain set up for Cloudflare Email Routing (Workers Paid). Turn this OFF if you are on the Workers Free plan or have no email domain — the site then uses in-app notifications only, and sign-up skips email verification while password resets are handled by an admin (see Readers). Email is also skipped automatically when the binding is absent.', 'Email'],
  ['self_registration', 'Allow reader self-registration', 'Visitors can create their own reader accounts. When off, the registration page is closed.', 'Reader registration'],
  ['registration_requires_approval', 'New registrations require approval', 'New readers wait for a CMS user to approve them before they can sign in.', 'Reader registration'],
  ['corrections_enabled', 'Enable the “Suggest a correction” form', 'When off, the correction form is removed from every page and article site-wide (and the per-item toggle is disabled). Turn this off to shut out correction-form spam entirely.', 'Corrections'],
];

export async function handleSettings(request, env, url, user) {
  const gate = requirePublisher(env, user, '/admin/settings'); if (gate) return gate;
  const path = url.pathname.replace(/\/$/, '');
  if (path !== '/admin/settings') return notFoundPage(env, user, path);
  const DB = env.DB;

  if (request.method === 'POST') {
    const form = await request.formData();
    const isAdmin = roleAtLeast(user, 'admin');
    // Check before anything is written, so a bad value saves nothing.
    const siteUrl = normaliseSiteUrl(form.get('site_url'));
    const siteUrlProblem = isAdmin ? siteUrlError(siteUrl) : null;
    if (siteUrlProblem) return redirect(backWith('/admin/settings', 'err', `Nothing was saved. ${siteUrlProblem}`));
    const embedHosts = String(form.get('embed_hosts') ?? '');
    const embedProblem = isAdmin ? embedHostsError(embedHosts) : null;
    if (embedProblem) return redirect(backWith('/admin/settings', 'err', `Nothing was saved. ${embedProblem}`));
    const emailFrom = String(form.get('email_from') ?? '').trim();
    if (emailFrom && (/[\r\n]/.test(emailFrom) || !/@/.test(emailFrom))) {
      return redirect(backWith('/admin/settings', 'err', 'Nothing was saved. The From address needs to be one address, such as My Site <hello@example.com>.'));
    }
    for (const [key] of TEXT_SETTINGS) {
      // The site URL decides where password-reset links point, so only an
      // admin changes it. For anybody else the stored value stays as it is.
      if (key === 'site_url') {
        if (isAdmin) await setSiteSetting(DB, key, siteUrl);
        continue;
      }
      // The embed list widens what the site will frame, so it is the admin's too.
      if (key === 'embed_hosts') {
        if (isAdmin) await setSiteSetting(DB, key, (parseEmbedHosts(embedHosts) ?? []).join('\n'));
        continue;
      }
      await setSiteSetting(DB, key, String(form.get(key) ?? '').trim());
    }
    for (const [key, , options, , , def] of SELECT_SETTINGS) {
      const val = String(form.get(key) ?? '').trim();
      const ok = options.some(([v]) => v === val);
      await setSiteSetting(DB, key, ok ? val : def);
    }
    for (const [key] of TOGGLE_SETTINGS) {
      await setSiteSetting(DB, key, form.get(key) ? '1' : '0'); // unchecked boxes aren't posted
    }
    await logActivity(DB, user, 'updated', 'settings', 'site settings');
    return redirect(backWith('/admin/settings', 'msg', 'Settings saved.'));
  }

  const settings = await getSiteSettings(DB);
  const isOn = (key) => String(settings[key] ?? '1') !== '0'; // absent row = enabled

  const textFields = TEXT_SETTINGS.map(([key, label, kind, hint]) => `
    <div class="field">
      <label for="set-${key}">${escapeHtml(label)}</label>
      ${kind === 'textarea'
        ? `<textarea id="set-${key}" name="${key}" rows="3"${ADMIN_ONLY_SETTINGS.has(key) && !roleAtLeast(user, 'admin') ? ' readonly' : ''}>${escapeHtml(key === 'embed_hosts' ? (parseEmbedHosts(settings[key]) ?? DEFAULT_EMBED_HOSTS).join('\n') : (settings[key] || ''))}</textarea>`
        : `<input type="text" id="set-${key}" name="${key}" value="${escapeAttr(settings[key] || '')}"${kind === 'media' ? ' data-media' : ''}${ADMIN_ONLY_SETTINGS.has(key) && !roleAtLeast(user, 'admin') ? ' readonly' : ''}>`}
      <p class="hint">${escapeHtml(hint)}</p>
    </div>`).join('');

  // Select settings, grouped into fieldsets by their fifth element.
  const selectGroups = {};
  SELECT_SETTINGS.forEach(([key, label, options, hint, group, def]) => {
    const cur = settings[key] || def;
    const opts = options.map(([v, l]) => `<option value="${escapeAttr(v)}"${cur === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('');
    (selectGroups[group] = selectGroups[group] || []).push(`
    <div class="field">
      <label for="set-${key}">${escapeHtml(label)}</label>
      <select id="set-${key}" name="${key}">${opts}</select>
      <p class="hint">${escapeHtml(hint)}</p>
    </div>`);
  });
  const selectFieldsets = Object.keys(selectGroups).map((g) =>
    `<fieldset><legend>${escapeHtml(g)}</legend>${selectGroups[g].join('')}</fieldset>`
  ).join('');

  // Group the toggles into a fieldset each (by their fourth element).
  const toggleGroups = {};
  TOGGLE_SETTINGS.forEach(([key, label, hint, group]) => {
    (toggleGroups[group] = toggleGroups[group] || []).push(`
    <div class="field field-check">
      <label><input type="checkbox" name="${key}" value="1"${isOn(key) ? ' checked' : ''}> ${escapeHtml(label)}</label>
      <p class="hint">${escapeHtml(hint)}</p>
    </div>`);
  });
  const toggleFieldsets = Object.keys(toggleGroups).map((g) =>
    `<fieldset><legend>${escapeHtml(g)}</legend>${toggleGroups[g].join('')}</fieldset>`
  ).join('');

  const content = `
    <div class="page-head"><h1>Settings</h1></div>
    ${noticeHtml(url)}
    <form method="post" action="/admin/settings">
      <fieldset><legend>Organisation &amp; SEO</legend>${textFields}</fieldset>
      ${selectFieldsets}
      ${toggleFieldsets}
      <div class="form-actions"><button class="btn" type="submit">Save settings</button></div>
    </form>`;

  return html(adminPage({ env, user, title: 'Settings', path, content, extraHead: BRANDING_CSS + MEDIA_PICKER_HEAD }));
}

// ── Email templates ──────────────────────────────────────────────────────────
// Defaults live in code (src/email.js EMAIL_TEMPLATE_DEFAULTS); rows in
// email_templates override them. Reset = delete the row.

const EMAIL_KEY = /^[a-z0-9_-]+$/i;

export async function handleEmails(request, env, url, user) {
  // Admin-only: the templates hold the words around password-reset and
  // confirmation links, so only the role that manages accounts edits them.
  if (!roleAtLeast(user, 'admin')) return null;
  const path = url.pathname.replace(/\/$/, '');
  const DB = env.DB;

  if (path === '/admin/emails') return emailsList(env, user, url);

  const mReset = path.match(/^\/admin\/emails\/([^/]+)\/reset$/);
  if (mReset && request.method === 'POST') {
    const key = mReset[1];
    if (!EMAIL_KEY.test(key)) return redirect('/admin/emails');
    await DB.prepare('DELETE FROM email_templates WHERE key = ?').bind(key).run();
    await logActivity(DB, user, 'reset', 'email template', key);
    // A custom template (no code default) is gone entirely once its row is deleted.
    return EMAIL_TEMPLATE_DEFAULTS[key]
      ? redirect(backWith(`/admin/emails/${key}`, 'msg', 'Reset to the default template.'))
      : redirect(backWith('/admin/emails', 'msg', `Deleted custom template "${key}".`));
  }

  const mEdit = path.match(/^\/admin\/emails\/([^/]+)$/);
  if (mEdit) {
    const key = mEdit[1];
    if (!EMAIL_KEY.test(key)) return notFoundPage(env, user, path);
    if (request.method === 'POST') return saveEmailTemplate(request, env, user, key);
    return emailEditPage(env, user, url, key);
  }

  return notFoundPage(env, user, path);
}

async function emailsList(env, user, url) {
  const { results } = await env.DB.prepare('SELECT key, subject FROM email_templates').all();
  const dbMap = Object.fromEntries((results || []).map((r) => [r.key, r]));
  const keys = [...new Set([...Object.keys(EMAIL_TEMPLATE_DEFAULTS), ...Object.keys(dbMap)])].sort();

  const rows = keys.map((key) => {
    const row = dbMap[key];
    const def = EMAIL_TEMPLATE_DEFAULTS[key];
    return `
      <tr>
        <td class="cell-main"><a href="/admin/emails/${escapeAttr(key)}"><code>${escapeHtml(key)}</code></a></td>
        <td data-label="Subject">${escapeHtml(row?.subject ?? def?.subject ?? '')}</td>
        <td data-label="Source">${row
          ? '<span class="status-pill modified">Customised</span>'
          : '<span class="status-pill draft">Default</span>'}</td>
      </tr>`;
  }).join('');

  const content = `
    <div class="page-head"><h1>Email templates</h1></div>
    ${noticeHtml(url)}
    <p class="muted">Subjects and bodies for every email the site sends. Defaults live in code;
      editing a template stores an override — Reset returns to the default.</p>
    ${keys.length ? `
    <table class="admin-table cards">
      <thead><tr><th>Template</th><th>Subject</th><th>Source</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : '<p class="muted">No email templates yet — they appear here once the email system defines its defaults.</p>'}`;

  return html(adminPage({ env, user, title: 'Email templates', path: '/admin/emails', content, extraHead: BRANDING_CSS }));
}

async function emailEditPage(env, user, url, key) {
  const def = EMAIL_TEMPLATE_DEFAULTS[key];
  const row = await env.DB.prepare('SELECT * FROM email_templates WHERE key = ?').bind(key).first();
  if (!def && !row) return notFoundPage(env, user, `/admin/emails/${key}`);

  const subject = row?.subject ?? def?.subject ?? '';
  const body = row?.body ?? def?.body ?? '';

  // Document the {{variable}} placeholders when the default declares them.
  const varsHtml = Array.isArray(def?.variables) && def.variables.length
    ? `<p class="hint">Available placeholders:</p><ul class="small">${def.variables.map((v) => `<li><code>${escapeHtml(v)}</code></li>`).join('')}</ul>`
    : `<p class="hint">Placeholders written as <code>{{variable}}</code> are replaced with real values when
        the email is sent. The available variables depend on the template — the default subject and body
        show the ones it uses.</p>`;

  const content = `
    <p class="small"><a href="/admin/emails">← All email templates</a></p>
    <div class="page-head"><h1>Email template: <code>${escapeHtml(key)}</code></h1></div>
    ${noticeHtml(url)}
    <form method="post" action="/admin/emails/${escapeAttr(key)}">
      <div class="field">
        <label for="et-subject">Subject</label>
        <input type="text" id="et-subject" name="subject" value="${escapeAttr(subject)}" required>
      </div>
      <div class="field">
        <label for="et-body">Body (HTML)</label>
        <textarea id="et-body" name="body" rows="14" style="font-family:var(--font-mono);font-size:.85rem" required>${escapeHtml(body)}</textarea>
        <p class="hint">Written as HTML — wrap paragraphs in <code>&lt;p&gt;…&lt;/p&gt;</code>, since line breaks on their own won't show. A plain-text version is generated automatically for clients that ask for one.</p>
        ${varsHtml}
      </div>
      <div class="form-actions">
        <button class="btn" type="submit">Save template</button>
        ${row ? `<button class="btn btn-secondary btn-small" type="submit" formaction="/admin/emails/${escapeAttr(key)}/reset"
            title="${def ? 'Delete the override and return to the built-in default' : 'Delete this custom template entirely'}">
            ${def ? 'Reset to default' : 'Delete custom template'}</button>` : ''}
        ${!row && def ? '<span class="muted small">Currently using the built-in default.</span>' : ''}
      </div>
    </form>`;

  return html(adminPage({ env, user, title: `Email template — ${key}`, path: '/admin/emails', content, extraHead: BRANDING_CSS }));
}

async function saveEmailTemplate(request, env, user, key) {
  const form = await request.formData();
  const subject = String(form.get('subject') || '').trim();
  const body = String(form.get('body') || '').trim();
  if (!subject || !body) {
    return redirect(backWith(`/admin/emails/${key}`, 'err', 'Subject and body are both required.'));
  }
  await env.DB.prepare(
    `INSERT INTO email_templates (key, subject, body, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET subject = ?, body = ?, updated_at = datetime('now')`
  ).bind(key, subject, body, subject, body).run();
  await logActivity(env.DB, user, 'updated', 'email template', key);
  return redirect(backWith(`/admin/emails/${key}`, 'msg', 'Template saved.'));
}
