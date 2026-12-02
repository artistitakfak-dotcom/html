'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { mapNewsletterText, replaceNewsletterText } from '@/lib/newsletterHtml';

const VIEW_WIDTHS = { desktop: 800, mobile: 375 };

function previewSource(html, identifier, allowRemoteImages) {
  let prefix = `newsletter-text-${identifier.replace(/[^\w-]/g, '')}-`;
  while (html.includes(prefix)) prefix += '_';
  const ranges = mapNewsletterText(html);
  let marked = '';
  let position = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const { tokenStart } = ranges[i];
    marked += html.slice(position, tokenStart) + `<!--${prefix}${i}-->`;
    position = tokenStart;
  }
  marked += html.slice(position);

  // Keep the original document type at the start. The policy precedes imported
  // head content, even when the source is a fragment without a head.
  const prologue = /^\uFEFF?(?:[\t\n\r\f ]|<!--[\s\S]*?-->)*(?:<!doctype\b[^>]*>)?/i.exec(marked)[0];
  const policy = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data:${allowRemoteImages ? ' https:' : ''}`,
    'font-src data:',
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const protections = `<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`;
  return {
    html: marked.slice(0, prologue.length) + protections + marked.slice(prologue.length),
    prefix,
    ranges,
  };
}

function decodedText(document, raw) {
  const field = document.createElement('textarea');
  field.innerHTML = raw.replaceAll('<', '&lt;');
  return field.value.replace(/\r\n?/g, '\n');
}

function visibleText(document, node) {
  const parent = node.parentElement;
  if (!parent || !document.body.contains(parent)) return false;
  if (document.defaultView.getComputedStyle(parent).visibility !== 'visible') return false;
  const range = document.createRange();
  range.selectNodeContents(node);
  return Array.from(range.getClientRects()).some(({ width, height }) => width > 0 && height > 0);
}

function textAtPoint(document, event) {
  return document.caretPositionFromPoint?.(event.clientX, event.clientY)?.offsetNode
    ?? document.caretRangeFromPoint?.(event.clientX, event.clientY)?.startContainer;
}

export default function NewsletterPreview({ html, onHtmlChange, onUndo, onRedo }) {
  const identifier = useId();
  const [viewport, setViewport] = useState('desktop');
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [available, setAvailable] = useState([]);
  const [selection, setSelection] = useState(null);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const frameRef = useRef(null);
  const cleanupRef = useRef(null);
  const model = useMemo(
    () => previewSource(html, identifier, allowRemoteImages),
    [html, identifier, allowRemoteImages],
  );

  useEffect(() => () => cleanupRef.current?.(), []);

  const selected = selection?.source === html ? selection : null;

  function select(entry) {
    setSelection({ ...entry, source: html });
    setDraft(entry.text);
    setStatus('');
  }

  function apply(event) {
    event.preventDefault();
    if (!selected) return;
    if (draft === selected.text) {
      setStatus('No text changes.');
      return;
    }
    const updated = replaceNewsletterText(html, selected.range, draft);
    if (updated === html) {
      setStatus('Could not apply this edit. Select the text again, or use the code editor.');
      return;
    }
    setSelection(null);
    setStatus('Text updated. The rest of the newsletter is unchanged.');
    onHtmlChange(updated);
  }

  function bindPreview() {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) {
      setAvailable([]);
      return;
    }

    const entries = [];
    const byNode = new WeakMap();
    const walk = doc.createTreeWalker(doc.body, 128); // SHOW_COMMENT
    while (walk.nextNode()) {
      const comment = walk.currentNode;
      if (!comment.data.startsWith(model.prefix)) continue;
      const suffix = comment.data.slice(model.prefix.length);
      if (!/^\d+$/.test(suffix)) continue;
      const index = Number(suffix);
      const range = model.ranges[index];
      const node = comment.nextSibling;
      if (!range || node?.nodeType !== 3) continue;
      const token = decodedText(doc, html.slice(range.tokenStart, range.tokenEnd));
      const text = decodedText(doc, range.raw);
      // If the browser repaired malformed HTML and moved/merged this token,
      // editing that visual node would be ambiguous. Fail closed.
      if (!text.trim() || node.nodeValue !== token) continue;
      const entry = { index, range, node, text };
      entries.push(entry);
      byNode.set(node, entry);
    }

    function updateAvailable() {
      setAvailable(entries.filter(({ node }) => visibleText(doc, node)));
    }

    function click(event) {
      event.preventDefault();
      event.stopPropagation();
      let entry = byNode.get(textAtPoint(doc, event));
      if (!entry) {
        const candidates = entries.filter(({ node }) => (
          event.target.contains?.(node) && visibleText(doc, node)
        ));
        if (candidates.length === 1) [entry] = candidates;
      }
      if (entry && visibleText(doc, entry.node)) select(entry);
    }

    function stopNavigation(event) {
      if (event.type !== 'keydown' || (
        ['Enter', ' '].includes(event.key) && event.target.closest?.('a, button, input, select, textarea')
      )) event.preventDefault();
    }

    const blocked = ['auxclick', 'submit', 'beforeinput', 'drop', 'keydown'];
    doc.addEventListener('click', click, true);
    blocked.forEach((event) => doc.addEventListener(event, stopNavigation, true));
    doc.defaultView.addEventListener('resize', updateAvailable);
    updateAvailable();

    cleanupRef.current = () => {
      doc.removeEventListener('click', click, true);
      blocked.forEach((event) => doc.removeEventListener(event, stopNavigation, true));
      doc.defaultView?.removeEventListener('resize', updateAvailable);
    };
  }

  const width = VIEW_WIDTHS[viewport];
  const shownEntries = available.filter(({ range }) => html.slice(range.start, range.end) === range.raw);

  return (
    <section className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="border-b bg-slate-50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <strong className="mr-1 text-sm text-slate-800">Newsletter preview</strong>
          <div role="group" aria-label="Preview width" className="flex items-center gap-1">
            <Button size="sm" variant={viewport === 'desktop' ? 'default' : 'outline'} aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}>Desktop</Button>
            <Button size="sm" variant={viewport === 'mobile' ? 'default' : 'outline'} aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}>Mobile</Button>
          </div>
          <span className="text-xs text-slate-500">{width} px</span>
          <Button size="sm" variant="ghost" onClick={onUndo}>Undo</Button>
          <Button size="sm" variant="ghost" onClick={onRedo}>Redo</Button>
          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <input type="checkbox" checked={allowRemoteImages} onChange={(event) => setAllowRemoteImages(event.target.checked)} />
            Load remote images
          </label>
        </div>
        <p className="pt-1 text-xs text-slate-600">Click text to edit the copy without changing its layout. Use the code editor for styling and structure. This browser preview is not an Outlook rendering test.</p>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-2">
        <div className="mx-auto h-full min-h-40" style={{ width }}>
          <iframe
            ref={frameRef}
            title="Newsletter preview"
            srcDoc={model.html}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            width={width}
            className="block h-full border-0 bg-white"
            onLoad={bindPreview}
          />
        </div>
      </div>

      <div className="max-h-[42%] shrink-0 space-y-2 overflow-auto border-t bg-white px-3 py-2">
        <label className="block text-xs font-semibold text-slate-700">
          Newsletter text block
          <select
            className="mt-1 block w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm font-normal"
            value={selected?.index ?? ''}
            onChange={(event) => {
              const value = event.target.value;
              const entry = shownEntries.find(({ index }) => String(index) === value);
              if (entry) select(entry);
              else setSelection(null);
            }}
          >
            <option value="">Select visible text</option>
            {shownEntries.map(({ index, text }) => (
              <option value={index} key={index}>{text.trim().replace(/\s+/g, ' ').slice(0, 100)}</option>
            ))}
          </select>
        </label>

        {selected && (
          <form onSubmit={apply} className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Edit newsletter text
              <textarea rows={2} className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5 text-sm font-normal" value={draft} onChange={(event) => setDraft(event.target.value)} />
            </label>
            <Button size="sm" type="submit">Apply text edit</Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setSelection(null)}>Cancel</Button>
          </form>
        )}
        {status && <p role="status" className="text-xs text-slate-600">{status}</p>}
      </div>
    </section>
  );
}
