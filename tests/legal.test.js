import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGAL_UPDATED, termsHtml, privacyHtml } from '../src/legal.generated.js';
import {
  longDate, needsLegalNotice, safeNextPath,
  legalFooterLinksHtml, legalSignupLineHtml, legalSettingsLineHtml, legalNoticeHtml,
} from '../src/legal.js';
import { handleLegal } from '../src/routes/legal.js';

// This copy's own text: the private site has it, the public template has none.
test('the pages carry the site name, escaped, or are empty when there is no text', () => {
  if (LEGAL_UPDATED) {
    assert.match(LEGAL_UPDATED, /^\d{4}-\d{2}-\d{2}$/);
    for (const body of [termsHtml('A & <B>'), privacyHtml('A & <B>')]) {
      assert.match(body, /^<h1>/);
      assert.match(body, /A &amp; &lt;B&gt;/);
      assert.doesNotMatch(body, /\{\{site\}\}|<B>/);
    }
  } else {
    assert.equal(termsHtml('Site'), '');
    assert.equal(privacyHtml('Site'), '');
  }
});

test('with no text there is no page, link, line or notice', async () => {
  for (const fn of [legalFooterLinksHtml, legalSignupLineHtml, (u) => legalSettingsLineHtml('Site', u), (u) => legalNoticeHtml('/', u)]) {
    assert.equal(fn(null), '');
  }
  assert.equal(needsLegalNotice(null, null), false);
  if (!LEGAL_UPDATED) {
    for (const path of ['/terms', '/privacy']) {
      assert.equal(await handleLegal(new Request(`https://example.com${path}`), {}, new URL(`https://example.com${path}`)), null);
    }
  }
});

test('the links, lines and notice point at both pages', () => {
  const d = '2026-12-04';
  assert.match(legalFooterLinksHtml(d), /href="\/terms">Terms<.*href="\/privacy">Privacy</);
  assert.equal(legalSignupLineHtml(d).replace(/<[^>]+>/g, ''),
    'By creating an account you agree to the Terms of Use and the Privacy Policy.');
  assert.equal(legalSettingsLineHtml('A & B', d).replace(/<[^>]+>/g, ''),
    'What A &amp; B keeps, and why, is in the Privacy Policy.');
  const notice = legalNoticeHtml('/posts/x?page=2', d);
  assert.match(notice, /The <a href="\/terms">Terms of Use<\/a> and <a href="\/privacy">Privacy Policy<\/a> were updated on 4 December 2026\./);
  assert.match(notice, /method="post" action="\/reader\/legal\/seen"/);
  assert.match(notice, /name="next" value="\/posts\/x\?page=2"/);
  assert.match(notice, />Dismiss<\/button>/);
});

test('the notice shows for no date or an older one, and not for the current one', () => {
  assert.equal(needsLegalNotice(null, '2026-12-04'), true);
  assert.equal(needsLegalNotice('', '2026-12-04'), true);
  assert.equal(needsLegalNotice('2026-01-31', '2026-12-04'), true);
  assert.equal(needsLegalNotice('2026-12-04', '2026-12-04'), false);
  assert.equal(needsLegalNotice('2027-01-01', '2026-12-04'), false);
});

test('the date is written out in full, whatever the locale', () => {
  assert.equal(longDate('2026-12-04'), '4 December 2026');
  assert.equal(longDate('2027-01-31'), '31 January 2027');
  assert.equal(longDate('nonsense'), '');
});

test('Dismiss only ever goes back to a path on this site', () => {
  assert.equal(safeNextPath('/posts/x?page=2'), '/posts/x?page=2');
  for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '', null, '/a\nb']) {
    assert.equal(safeNextPath(bad), '/', String(bad));
  }
});
