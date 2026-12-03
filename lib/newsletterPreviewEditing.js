import {
  escapeNewsletterText, mapNewsletterElements, mapNewsletterText, previewPolicyInsertion,
} from './newsletterHtml.js';

export function renderNewsletterPreview(source, id, remote) {
  let marker = `kio-preview-${id.replace(/[^\w-]/g, '')}-`;
  while (source.toLowerCase().includes(marker.toLowerCase())) marker += '_';
  const ranges = mapNewsletterText(source);
  const elements = mapNewsletterElements(source);
  const policy = [
    "default-src 'none'", "script-src 'none'", "form-action 'none'", "base-uri 'none'",
    `style-src 'unsafe-inline'${remote ? ' https:' : ''}`,
    `img-src data:${remote ? ' https:' : ''}`,
    `font-src data:${remote ? ' https:' : ''}`,
  ].join('; ');
  const guard = `<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;
  const inserts = [
    { at: previewPolicyInsertion(source), value: guard },
    ...ranges.map(({ tokenStart }, i) => ({ at: tokenStart, value: `<!--${marker}${i}-->` })),
    ...elements.map(({ insertAt }, i) => ({ at: insertAt, value: ` data-${marker}="${i}"` })),
  ].sort((a, b) => a.at - b.at);
  let html = '';
  let offset = 0;
  for (const { at, value } of inserts) {
    html += source.slice(offset, at) + value;
    offset = at;
  }
  return { html: html + source.slice(offset), marker, ranges, elements, source, remote };
}

function decode(doc, raw) {
  const box = doc.createElement('textarea');
  box.innerHTML = raw.replaceAll('<', '&lt;');
  return box.value.replace(/\r\n?/g, '\n');
}

export function bindNewsletterNodes(doc, model) {
  const entries = [];
  const byNode = new WeakMap();
  const byElement = new WeakMap();
  const elementNodes = new Map();
  const attr = `data-${model.marker}`.toLowerCase();
  for (const element of doc.querySelectorAll(`[${attr}]`)) {
    const index = Number(element.getAttribute(attr));
    element.removeAttribute(attr);
    if (model.elements[index]?.name !== element.localName || !doc.body.contains(element)) continue;
    // The adoption-agency algorithm can clone a malformed inline tag.
    if (elementNodes.has(index)) {
      byElement.delete(elementNodes.get(index));
      elementNodes.set(index, null);
    } else {
      byElement.set(element, index);
      elementNodes.set(index, element);
    }
  }
  const walker = doc.createTreeWalker(doc.body, 128);
  const markers = [];
  while (walker.nextNode()) {
    const mark = walker.currentNode;
    if (!mark.data.startsWith(model.marker)) continue;
    markers.push(mark);
    const index = Number(mark.data.slice(model.marker.length));
    const range = model.ranges[index];
    const node = mark.nextSibling;
    if (!range || node?.nodeType !== 3 ||
        node.data !== decode(doc, model.source.slice(range.tokenStart, range.tokenEnd))) continue;
    const prefix = decode(doc, model.source.slice(range.tokenStart, range.start));
    const suffix = decode(doc, model.source.slice(range.end, range.tokenEnd));
    const text = decode(doc, range.raw);
    if (!text.trim() || node.data !== prefix + text + suffix) continue;
    const entry = { ...range, node, text, prefix, suffix, index };
    entries.push(entry);
    byNode.set(node, entry);
  }
  markers.forEach((mark) => mark.remove());
  return {
    entries, byNode, byElement, elementNodes,
    elements: model.elements.map((element) => ({ ...element })),
  };
}

export function applyNewsletterCopy(source, binding, edits) {
  // Process backward so source offsets are still valid for each original edit.
  const sorted = [...edits].sort((a, b) => b.entry.start - a.entry.start);
  if (!sorted.every(({ entry }) => source.slice(entry.start, entry.end) === entry.raw)) return source;
  for (const { entry, text } of sorted) {
    if (text === entry.text) continue;
    const oldEnd = entry.end;
    const raw = escapeNewsletterText(text);
    const delta = raw.length - (oldEnd - entry.start);
    source = source.slice(0, entry.start) + raw + source.slice(oldEnd);
    entry.raw = raw;
    entry.text = text;
    entry.end += delta;
    entry.tokenEnd += delta;
    for (const other of binding.entries) {
      if (other !== entry && other.start >= oldEnd) {
        other.start += delta;
        other.end += delta;
        other.tokenStart += delta;
        other.tokenEnd += delta;
      }
    }
    for (const element of binding.elements) {
      if (element.start >= oldEnd) {
        element.start += delta;
        element.end += delta;
        element.insertAt += delta;
      }
    }
  }
  return source;
}

const COPY_BLOCK = 'address,blockquote,caption,dd,div,dt,h1,h2,h3,h4,h5,h6,li,p,pre,td,th,body';
const sameBlock = (left, right) => left.node.parentElement.closest(COPY_BLOCK) ===
  right.node.parentElement.closest(COPY_BLOCK);

export function selectedNewsletterCopy(doc, binding) {
  const selection = doc.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const first = binding.byNode.get(range.startContainer);
  const last = binding.byNode.get(range.endContainer);
  if (!first || !last || !sameBlock(first, last)) return null;
  const a = binding.entries.indexOf(first);
  const b = binding.entries.indexOf(last);
  const runs = binding.entries.slice(a, b + 1);
  if (!runs.length || !runs.every((entry) => sameBlock(first, entry) && entry.node.isConnected)) return null;
  const offset = (entry, n) => Math.max(0, Math.min(entry.text.length, n - entry.prefix.length));
  return { runs, start: offset(first, range.startOffset), end: offset(last, range.endOffset), collapsed: range.collapsed };
}

export function deletionOffsets(text, at, direction) {
  const boundaries = [0];
  const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  for (const part of graphemes?.segment(text) ?? Array.from(text, (segment) => ({ segment }))) {
    boundaries.push(boundaries.at(-1) + part.segment.length);
  }
  const left = boundaries.findLast((n) => n < at) ?? 0;
  const right = boundaries.find((n) => n > at) ?? text.length;
  return direction === 'backward' ? [left, at] : [at, right];
}
