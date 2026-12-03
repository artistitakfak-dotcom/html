import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatNewsletterHtml, cleanNewsletterHtml, cleanOptionList, defaultCleanOptions } from '../lib/cleanHtml.js';
import { mapNewsletterText, replaceNewsletterText } from '../lib/newsletterHtml.js';
import { buildHtmlExport } from '../lib/htmlExport.mjs';

const fixture = readFileSync(new URL('./fixtures/newsletter-bilingual.html', import.meta.url), 'utf8');
const matches = (html, re) => html.match(re) ?? [];
const comments = html => matches(html, /<!--[\s\S]*?-->/g);
const styles = html => matches(html, /<style\b[^>]*>[\s\S]*?<\/style>/gi);
const layoutTags = html => matches(html, /<\/?(?:table|tr|td|h1|h2|strong|p|a)\b[^>]*>/gi);

test('newsletter formatting preserves the source envelope, client-specific markup and layout declarations', () => {
  const formatted = formatNewsletterHtml(fixture);

  assert.ok(formatted.startsWith('<!DOCTYPE html>'));
  assert.ok(formatted.includes('<html lang="sq" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">'));
  assert.ok(formatted.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0">'));
  assert.ok(formatted.includes('<title>Njoftim bankar / Banking update</title>'));
  assert.deepEqual(comments(formatted), comments(fixture));
  assert.deepEqual(styles(formatted), styles(fixture));
  assert.deepEqual(layoutTags(formatted), layoutTags(fixture));
  assert.ok(formatted.includes('Dërgo <strong style="font-weight:bold;">pagesa</strong> në LEK &amp; EUR, 24/7.'));
  assert.ok(formatted.includes('Më shumë hapësirë:&nbsp;&nbsp;çdo ditë.'));
  assert.ok(formatted.includes('Send <strong style="font-weight:bold;">payments</strong> in LEK &amp; EUR, 24/7.'));
  assert.equal(formatNewsletterHtml(formatted), formatted, 'formatting a second time must not grow or alter the newsletter');
});

test('newsletter mode ignores destructive cleaner options; explicit comment removal protects Outlook syntax', () => {
  const destructiveOptions = {
    clearInlineStyles: true,
    clearClassesAndIds: true,
    clearSpanTags: true,
    clearAllTags: true,
    clearTagAttributes: true,
    clearTables: true,
    convertTablesToDivs: true,
    clearLinks: true,
    clearImages: true,
    characterEncoding: true,
    organizeTreeView: false,
  };

  assert.equal(cleanNewsletterHtml(fixture, destructiveOptions), fixture);
  const stripped = cleanNewsletterHtml(fixture, { ...destructiveOptions, clearComments: true });
  const expected = fixture.replace('<!-- ordinary head comment retained by default -->', '')
    .replace('<!-- ordinary body comment retained by default -->', '');
  assert.equal(stripped, expected);
});

test('map exposes rendered copy, excludes head and hidden Outlook/VML, and distinguishes duplicate copy', () => {
  const ranges = mapNewsletterText(fixture);
  assert.ok(ranges.some(range => range.raw === 'Pagesa të menjëhershme'));
  assert.ok(ranges.some(range => range.raw === 'Instant payments'));
  assert.equal(ranges.filter(range => range.raw === 'Mëso më shumë').length, 1, 'only non-MSO CTA copy is rendered');
  assert.ok(!ranges.some(range => range.raw.includes('Njoftim bankar')));
  for (const range of ranges) assert.equal(fixture.slice(range.start, range.end), range.raw);

  const duplicate = '<table><tr><td><p>Same text</p><p>Same text</p></td></tr></table>';
  const twice = mapNewsletterText(duplicate).filter(range => range.raw === 'Same text');
  assert.equal(twice.length, 2);
  assert.ok(twice[1].start > twice[0].end);
  assert.equal(
    replaceNewsletterText(duplicate, twice[1], 'Edited copy'),
    '<table><tr><td><p>Same text</p><p>Edited copy</p></td></tr></table>',
  );
});

test('visual copy edits replace only the intended source range and encode literal HTML delimiters', () => {
  const range = mapNewsletterText(fixture).find(entry => entry.raw === 'Pagesa të menjëhershme');
  assert.ok(range);
  const changed = replaceNewsletterText(fixture, range, 'Pagesa & oferta <sot>');
  assert.equal(changed, fixture.slice(0, range.start) + 'Pagesa &amp; oferta &lt;sot&gt;' + fixture.slice(range.end));
  assert.deepEqual(comments(changed), comments(fixture));
  assert.deepEqual(styles(changed), styles(fixture));
});

test('newsletter HTML and TXT use the exact same UTF-8 HTML source; general editor keeps its filename', () => {
  const html = buildHtmlExport(fixture, 'html', 'newsletter');
  const txt = buildHtmlExport(fixture, 'txt', 'newsletter');
  assert.match(html.filename, /\.html$/);
  assert.match(txt.filename, /\.txt$/);
  assert.match(html.type, /^text\/html\s*;\s*charset=utf-8$/i);
  assert.match(txt.type, /^text\/plain\s*;\s*charset=utf-8$/i);
  assert.equal(html.text, fixture);
  assert.equal(txt.text, fixture);
  assert.deepEqual(Buffer.from(html.text, 'utf8'), Buffer.from(txt.text, 'utf8'));
  assert.equal(buildHtmlExport('<p>General markup</p>', 'html', 'general').filename, 'document.html');
});


test('generic cleaner starts with non-destructive defaults and still exposes its optional operations', () => {
  const options = cleanOptionList.map(option => option.key);
  for (const key of ['clearComments', 'clearInlineStyles', 'clearClassesAndIds', 'clearTables', 'convertTablesToDivs', 'clearAllTags']) {
    assert.ok(options.includes(key), key + ' remains available in general-purpose mode');
    assert.equal(defaultCleanOptions[key], false, key + ' must be opt-in');
  }
  assert.equal(defaultCleanOptions.organizeTreeView, true);
});

test('a stale visual source range is rejected without altering its replacement page', () => {
  const range = mapNewsletterText(fixture).find(entry => entry.raw === 'Instant payments');
  assert.ok(range);
  const changed = fixture.replace('Instant payments', 'Instant transfers');
  assert.equal(replaceNewsletterText(changed, range, 'Wrong target'), changed);
});

test('visual attribute changes preserve surrounding source and reject stale elements', async () => {
  const { mapNewsletterElements, updateNewsletterAttribute, previewPolicyInsertion } = await import('../lib/newsletterHtml.js');
  const html = '<!doctype html><html lang="sq"><head data-x="1"><style>p{color:#222}</style></head><body><!--[if mso]><a href="keep">button</a><![endif]--><a HREF = \'old\' STYLE="font-size:12px;">Mëso</a><img width=32 alt="Old"></body></html>';
  const entries = mapNewsletterElements(html);
  assert.equal(entries.filter((node) => node.name === 'a').length, 1);
  assert.equal(html.slice(0, previewPolicyInsertion(html)), '<!doctype html><html lang="sq"><head data-x="1">');
  const anchor = entries.find((node) => node.name === 'a');
  const expected = html.replace("HREF = 'old'", "HREF = 'https://example.com/a?x=3&amp;y=4'");
  assert.equal(updateNewsletterAttribute(html, anchor, 'href', 'https://example.com/a?x=3&y=4'), expected);
  assert.equal(updateNewsletterAttribute(expected, anchor, 'href', 'stale'), expected);
  const image = entries.find((node) => node.name === 'img');
  assert.equal(updateNewsletterAttribute(html, image, 'width', '100%'), html.replace('width=32', 'width="100%"'));
  assert.equal(updateNewsletterAttribute(html, image, 'onclick', 'ignored'), html);
});

test('direct text changes keep entity escaping and adjust subsequent element offsets', async () => {
  const { mapNewsletterElements, mapNewsletterText, updateNewsletterAttribute } = await import('../lib/newsletterHtml.js');
  const { applyNewsletterCopy, deletionOffsets } = await import('../lib/newsletterPreviewEditing.js');
  const source = '<p>Say <b>hello</b> now</p><img width="10">';
  const binding = {
    entries: mapNewsletterText(source).map((range) => ({ ...range, text: range.raw })),
    elements: mapNewsletterElements(source),
  };
  const [first, second] = binding.entries;
  const updated = applyNewsletterCopy(source, binding, [{ entry: first, text: 'Thuaj' }, { entry: second, text: '<Përshëndetje>' }]);
  assert.equal(updated, '<p>Thuaj <b>&lt;Përshëndetje&gt;</b> now</p><img width="10">');
  const image = binding.elements.find(({ name }) => name === 'img');
  assert.equal(updateNewsletterAttribute(updated, image, 'width', '22'), updated.replace('width="10"', 'width="22"'));
  assert.deepEqual(deletionOffsets('a🇦🇱b', 'a🇦🇱'.length, 'backward'), [1, 'a🇦🇱'.length]);
});

test('inserted artwork has a safe URL, aspect-ratio styling and an Outlook width fallback', async () => {
  const { buildNewsletterImage, fittedImageWidth } = await import('../lib/newsletterImages.js');
  const w = fittedImageWidth(2400, 620, 1600);
  assert.equal(w, 620);
  assert.equal(fittedImageWidth('', 620, 100), 100);
  assert.equal(buildNewsletterImage('javascript:alert(1)', 'No', w), '');
  const markup = buildNewsletterImage('https://example.com/photo?q=1&x=2', '"Shembull"', w);
  assert.equal(markup, '<img src="https://example.com/photo?q=1&amp;x=2" alt="&quot;Shembull&quot;" width="620" style="display:block;width:100%;max-width:620px;height:auto;">');
});
