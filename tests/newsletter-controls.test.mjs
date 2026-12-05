import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNewsletterInsert, newsletterLinkUrl } from '../lib/newsletterControls.js';

test('email CTA is a linked table, escaping copy and destination while rejecting unsafe input', () => {
  const html=buildNewsletterInsert('button',{label:'Take <action>',url:'https://example.com/?a=1&b=2',background:'#112233',foreground:'#ffffff'});
  assert.match(html, /role="presentation"/);
  assert.match(html, /bgcolor="#112233"/);
  assert.match(html, /href="https:\/\/example.com\/\?a=1&amp;b=2"/);
  assert.match(html, /Take &lt;action&gt;/);
  assert.equal(newsletterLinkUrl('javascript:alert(1)'),null);
  assert.equal(newsletterLinkUrl('https://'),null);
  assert.equal(newsletterLinkUrl('https://example.com/a b'),null);
  assert.equal(buildNewsletterInsert('button',{label:'Button',url:'//example.com'}),null);
});
test('block markup stays bounded, supports one list item per line and is sized fluidly', () => {
  assert.equal(buildNewsletterInsert('table',{rows:2,columns:7}),null);
  const html=buildNewsletterInsert('table',{rows:2,columns:3});
  assert.equal([...html.matchAll(/<td /g)].length,6);
  assert.match(html,/width="100%"/);
  assert.match(html,/width="34%"/);
  assert.match(buildNewsletterInsert('ordered',{label:'One\nTwo\n\nThree'}),/<ol[^>]*><li>One<\/li><li>Two<\/li><li>Three<\/li><\/ol>/);
});
