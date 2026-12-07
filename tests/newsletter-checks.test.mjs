import assert from 'node:assert/strict';
import test from 'node:test';
import { checkNewsletterContent, checkNewsletterLayout } from '../lib/newsletterChecks.js';

test('source check finds missing, unsafe and unresolved links without probing valid external URLs', () => {
  const html = [
    '<p><a href="https://example.com/x?y=1&amp;z=2">External</a></p>',
    '<p><a href="https://example.test/unverified">Not probed</a></p>',
    '<p><a href="mailto:hello@example.com">Email</a><a href="tel:+355123">Call</a></p>',
    '<p><a href="#caf%C3%A9">Local jump</a><a name="café"></a></p>',
    '<p><a href="#unknown">Unknown</a><a href="/relative">Relative</a></p>',
    '<p><a href="">Empty</a><a href="javascript&colon;alert(1)">Unsafe</a></p>',
  ].join('\n');
  const { counts, issues } = checkNewsletterContent(html);
  assert.equal(counts.externalLinks, 2);
  assert.deepEqual(issues.map(({ code, line }) => [code, line]), [
    ['broken-anchor', 5], ['invalid-link', 5], ['missing-link', 6], ['invalid-link', 6],
  ]);
  assert.ok(issues.every(({ start, severity }) => html.slice(start, start + 2) === '<a' && severity === 'error'));
});

test('source check distinguishes decorative images, hosted images and nonportable image sources', () => {
  const html = [
    '<img src="https://images.example.test/decorative.png" alt="">',
    '<IMG SRC=https://images.example.test/needs-alt.png>',
    '<img src="relative.png" alt="Product">',
    '<img src="data:image/png;base64,AA==" alt="Sample">',
    '<img src="cid:attachment.png" alt="Attached">',
    '<img src="" alt="Sample">',
    '<img src="http://images.example.test/old.png" alt="Sample">',
  ].join('\r\n');
  const { counts, issues } = checkNewsletterContent(html);
  assert.equal(counts.images, 7);
  assert.equal(counts.hostedImages, 3);
  assert.deepEqual(issues.map(({ code, line }) => [code, line]), [
    ['missing-alt', 2], ['nonportable-image', 3], ['embedded-image', 4],
    ['cid-image', 5], ['missing-image', 6], ['http-image', 7],
  ]);
});

test('source check flags merge fields for review but ignores comments and styles', () => {
  const html = [
    '<style>.x::before {content:"Lorem ipsum"}</style>',
    '<!--[if mso]><img src="outlook-only.png" /><![endif]-->',
    '<!-- {{Comment}} -->',
    '<p>Hello {{ first_name }}, we have an update.</p>',
    '<a href="%%CLICK_URL%%">Read</a>',
    '<img src="[[IMG_URL]]" alt="[alt text]">',
  ].join('\n');
  assert.deepEqual(checkNewsletterContent(html).issues.map(({ code, line }) => [code, line]), [
    ['copy-placeholder', 4], ['link-placeholder', 5], ['alt-placeholder', 6], ['image-placeholder', 6],
  ]);
  assert.equal(checkNewsletterContent('   ').issues[0].code, 'empty');
});

test('layout check reports measured viewport overflow and locates the authored element', () => {
  const html = '<div>Demo</div>\n<img src="https://images.example.test/a.png" alt="Newsletter">';
  const model = { marker: 'check', elements: [{ start: 0 }, { start: html.indexOf('<img') }] };
  const node = { getBoundingClientRect: () => ({ width: 570, height: 65, right: 575 }), getAttribute: () => '1' };
  const doc = {
    body: { scrollWidth: 575 }, documentElement: { scrollWidth: 575 },
    defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
    querySelectorAll: (q) => q === '[data-check]' ? [node] : [],
  };

  assert.deepEqual(checkNewsletterLayout(html, doc, model, 800), []);
  const [issue] = checkNewsletterLayout(html, doc, model, 375);
  assert.equal(issue.code, 'layout-overflow');
  assert.equal(issue.line, 2);
  assert.match(issue.message, /Mobile \(375px\).*200px/);
  assert.equal(checkNewsletterLayout(html, null, model, 375)[0].code, 'layout-unavailable');
});

test('Outlook CTA note flags an unmatched URL only as a source review', () => {
  const html = [
    '<!--[if gte mso 9]><v:roundrect href="https://example.test/outlook" style="width:160px"><center>Read</center></v:roundrect><![endif]-->',
    '<!--[if mso]><v:roundrect href="https://example.test/read?a=1&amp;b=2"><center>Read</center></v:roundrect><![endif]-->',
    '<!--[if !mso]><v:roundrect href="https://example.test/not-outlook"><center>Read</center></v:roundrect><![endif]-->',
    '<a href="https://example.test/read?a=1&b=2">Read</a>',
  ].join('\n');
  const [issue, ...rest] = checkNewsletterContent(html).issues;
  assert.equal(rest.length, 0);
  assert.equal(issue.code, 'outlook-link-review');
  assert.equal(issue.line, 1);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.previewLocatable, false);
  assert.equal(html.slice(issue.start, issue.start + '<v:roundrect'.length), '<v:roundrect');
});
