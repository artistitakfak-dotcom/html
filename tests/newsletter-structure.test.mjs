import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapNewsletterElements, newsletterBlockInsertionPoint, newsletterElementRange,
  resizeNewsletterTable, updateNewsletterAttribute,
} from '../lib/newsletterHtml.js';

const elements = (source, target) => mapNewsletterElements(source).filter(({ name }) => name === target);
const conditional = '<!--[if mso]><v:roundrect href="https://example.com/old"/><![endif]-->';
const styles = '<style>@media(max-width:480px){.body{width:100%!important}}</style>';

test('returns the exact selected source boundaries without reading comments as authored elements', () => {
  const marker = '<P DATA-x="1">Përshëndetje <strong>botë</strong></P>';
  const source = `${styles}<body>${conditional}${marker}<img src="photos/test.jpg" /></body>`;
  const [paragraph] = elements(source, 'p');
  const range = newsletterElementRange(source, paragraph);
  assert.equal(source.slice(range.start, range.end), marker);
  assert.equal(source.slice(range.innerStart, range.innerEnd), 'Përshëndetje <strong>botë</strong>');
  assert.equal(newsletterElementRange(source, elements(source, 'img')[0]), null);
  assert.equal(newsletterElementRange(source.replace('DATA-x', 'data-y'), paragraph), null);
  const repaired = '<p>Missing <strong>end</p>';
  assert.equal(newsletterElementRange(repaired, elements(repaired, 'p')[0]), null);
});

test('inserts blocks as siblings of paragraphs or inside a selected cell, not between rows', () => {
  const fragment = '<table><tbody><tr><td><p>Welcome <em>inside</em></p></td></tr></tbody></table>';
  const [inside] = elements(fragment, 'em');
  assert.deepEqual(newsletterBlockInsertionPoint(fragment, inside), fragment.indexOf('</p>') + 4);
  assert.deepEqual(newsletterBlockInsertionPoint(fragment, elements(fragment, 'td')[0]), fragment.indexOf('</td>'));
  assert.equal(newsletterBlockInsertionPoint(fragment, elements(fragment, 'tr')[0]), -1);
  assert.equal(newsletterBlockInsertionPoint(fragment), fragment.length);
  const doc = `<!doctype html><html><head>${styles}</head><body>${fragment}</body></html>`;
  assert.equal(newsletterBlockInsertionPoint(doc), doc.indexOf('</body>'));
  assert.equal(newsletterBlockInsertionPoint('<script>missing'), -1);
  assert.equal(newsletterBlockInsertionPoint('<div>missing'), -1);
  const linkedBlock = '<a href="https://example.com"><div>Already linked</div></a>';
  assert.equal(newsletterBlockInsertionPoint(linkedBlock, elements(linkedBlock, 'div')[0]), -1);
});

test('changes only the requested legacy attribute on the selected source tag', () => {
  const source = `${conditional}<table ROLE='presentation'><tr><td BGCOLOR = '#fff' class="body">Text</td></tr></table>${styles}`;
  assert.equal(updateNewsletterAttribute(source, elements(source, 'td')[0], 'bgcolor', '#123456'), source.replace('#fff', '#123456'));
  assert.equal(updateNewsletterAttribute(source, elements(source, 'table')[0], 'cellpadding', '8'), source.replace('<table ', '<table cellpadding="8" '));
});

test('adds or removes a row adjacent to the selected cell without changing the rest of the newsletter', () => {
  const rowA = '<tr><td style="padding:10px">Një</td><td>Two</td></tr>';
  const rowB = '<tr id="keep"><td>Tre</td><td>Four</td></tr>';
  const source = `${styles}<body>${conditional}<table role="presentation"><tbody>\n${rowA}\n${rowB}\n</tbody></table></body>`;
  const [cell] = elements(source, 'td');
  assert.equal(resizeNewsletterTable(source, cell, 'add-row'), source.replace(rowA, `${rowA}<tr><td>New cell</td><td>New cell</td></tr>`));
  assert.equal(resizeNewsletterTable(source, cell, 'remove-row'), source.replace(rowA, ''));
});

test('adds or removes only the selected column across explicit table sections', () => {
  const source = '<table><thead><tr><th>Një</th><th>Two</th></tr></thead><tbody><tr><td><strong>Tre</strong></td><td>Four</td></tr></tbody></table>';
  const [target] = elements(source, 'strong');
  const plus = resizeNewsletterTable(source, target, 'add-column');
  assert.equal(plus, source.replace('</th>', '</th><th>New cell</th>').replace('</td>', '</td><td>New cell</td>'));
  const minus = resizeNewsletterTable(source, target, 'remove-column');
  assert.equal(minus, source.replace('<th>Një</th>', '').replace('<td><strong>Tre</strong></td>', ''));
  assert.equal(resizeNewsletterTable(source, elements(source, 'tr')[0], 'remove-row'), source, 'keeps a single-row section intact');
});

test('refuses conditional, merged, nested, ragged or parser-repaired layouts', () => {
  for (const content of [
    '<tr><td>One</td><td colspan="2">Merged</td></tr>',
    '<tr><td>A</td><td rowspan="2">B</td></tr><tr><td>C</td></tr>',
    '<tr><td>A<table><tr><td>Nested</td></tr></table></td><td>B</td></tr>',
    '<tr><td>One</td><td>Two</td></tr><tr><td>Three</td></tr>',
    '<tr><td>One<td>Two</tr>',
    `<tr><td>One</td><td>${conditional}</td></tr>`,
    '<tr><td>A</td><td>B</td></tr><!--[if !mso]><!--><tr><td>C</td><td>D</td></tr><!--<![endif]-->',
    '<colgroup><col width="50%"><col width="50%"></colgroup><tr><td>A</td><td>B</td></tr>',
  ]) {
    const source = `<table>${content}</table>`;
    assert.equal(resizeNewsletterTable(source, elements(source, 'table')[0], 'add-column'), source);
  }
  const single = '<table><tr><td>One</td></tr></table>';
  const [table] = elements(single, 'table');
  assert.equal(resizeNewsletterTable(single, table, 'remove-column'), single);
  assert.equal(resizeNewsletterTable(single, table, 'remove-row'), single);
});

test('does not delete preserved source comments as a side effect of row or column removal', () => {
  const source = '<table><tr><td><!-- keep -->One</td><td>Two</td></tr><tr><td>Three</td><td>Four</td></tr></table>';
  const [cell] = elements(source, 'td');
  assert.equal(resizeNewsletterTable(source, cell, 'remove-row'), source);
  assert.equal(resizeNewsletterTable(source, cell, 'remove-column'), source);
  assert.match(resizeNewsletterTable(source, cell, 'add-column'), /<!-- keep -->One/);
});

test('merge right retains both cell contents, then split restores the grid without duplicating IDs', () => {
  const row = `<TR><TD id="keep" style='padding:8px;'><strong>Një</strong></TD><td style="padding:8px;">Two</td></TR>`;
  const source = `${styles}<body>${conditional}<table>${row}<tr><td>Three</td><td>Four</td></tr></table></body>`;
  const [one] = elements(source, 'td');
  const merged = resizeNewsletterTable(source, one, 'merge-right');
  assert.equal(merged, source.replace(row, `<TR><TD colspan="2" id="keep" style='padding:8px;'><strong>Një</strong> Two</TD></TR>`));
  const [mergedCell] = elements(merged, 'td');
  assert.equal(resizeNewsletterTable(merged, mergedCell, 'split-cell'), merged
    .replace('colspan="2"', '')
    .replace(' Two</TD>', ` Two</TD><td style='padding:8px;'>New cell</td>`));
});

test('merge down uses logical columns under existing spans and split reinserts before the right cell', () => {
  const source = '<table><tbody>' +
    '<tr><td rowspan="2">Tall</td><td>Join</td><td>Keep One</td></tr>' +
    '<tr><!-- before --><td><em>Below</em></td><td>Keep Two</td></tr>' +
    '</tbody></table>';
  const [, target] = elements(source, 'td');
  const merged = resizeNewsletterTable(source, target, 'merge-down');
  assert.equal(merged, source.replace('<td>Join</td>', '<td rowspan="2">Join <em>Below</em></td>').replace('<td><em>Below</em></td>', ''));
  const [, mergedCell] = elements(merged, 'td');
  const split = resizeNewsletterTable(merged, mergedCell, 'split-cell');
  assert.equal(split, merged.replace('<td rowspan="2">Join', '<td >Join').replace('<!-- before -->', '<!-- before --><td>New cell</td>'));
});

test('splits a combined two-by-two span and keeps original content in the first cell', () => {
  const source = '<table><tbody><tr><td>Left</td><td colspan="2" rowspan="2">Span</td><td>Right</td></tr>' +
    '<tr><td>Lower Left</td><td>Lower Right</td></tr></tbody></table>';
  const [, span] = elements(source, 'td');
  assert.equal(resizeNewsletterTable(source, span, 'split-cell'), source
    .replace('<td colspan="2" rowspan="2">Span</td>', '<td  >Span</td><td>New cell</td>')
    .replace('<td>Lower Right</td>', '<td>New cell</td><td>New cell</td><td>Lower Right</td>'));
});

test('can split a merge which temporarily leaves the lower row covered by a single cell', () => {
  const source = '<table><tr><td>One</td></tr><tr><td>Two</td></tr></table>';
  const [one] = elements(source, 'td');
  const merged = resizeNewsletterTable(source, one, 'merge-down');
  assert.equal(merged, '<table><tr><td rowspan="2">One Two</td></tr><tr></tr></table>');
  assert.equal(resizeNewsletterTable(merged, elements(merged, 'td')[0], 'split-cell'),
    '<table><tr><td >One Two</td></tr><tr><td>New cell</td></tr></table>');
});

test('span operations refuse unsafe dimensions, protected markup, conflicting styles, and distinct row groups', () => {
  for (const donor of ['<td id="linked">Two</td>', '<td style="background:red">Two</td>',
    '<td><!-- keep -->Two</td>', `<td>${conditional}Two</td>`, '<th>Two</th>', '<td width="400">Two</td>']) {
    const source = `<table><tr><td>One</td>${donor}</tr></table>`;
    assert.equal(resizeNewsletterTable(source, elements(source, 'td')[0], 'merge-right'), source);
  }
  const groups = '<table><thead><tr><th>One</th></tr></thead><tbody><tr><th>Two</th></tr></tbody></table>';
  assert.equal(resizeNewsletterTable(groups, elements(groups, 'th')[0], 'merge-down'), groups);
  for (const source of ['<table><tr><td colspan="2" style="max-width:600px">Span</td></tr></table>',
    '<table><thead><tr><td rowspan="2">Span</td></tr></thead><tbody><tr></tr></tbody></table>',
    '<table><tr><td rowspan="0">Span</td></tr><tr></tr></table>',
    '<table><tr><td colspan="2" COLSPAN="3">Span</td></tr></table>']) {
    assert.equal(resizeNewsletterTable(source, elements(source, 'td')[0], 'split-cell'), source);
  }
});
