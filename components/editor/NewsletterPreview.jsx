'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { mapNewsletterElements, newsletterImageInsertionPoint, updateNewsletterAttribute } from '@/lib/newsletterHtml';
import { buildNewsletterImage, fittedImageWidth, imageSpace, newsletterImageSource, readNewsletterImage } from '@/lib/newsletterImages';
import {
  applyNewsletterCopy, bindNewsletterNodes, deletionOffsets, renderNewsletterPreview, selectedNewsletterCopy,
} from '@/lib/newsletterPreviewEditing';

const IMAGE_CONTAINER = 'body,td,th,p,div,li,blockquote,section,figure,h1,h2,h3,h4,h5,h6';
const VIEW_WIDTHS = { desktop: 800, mobile: 375 };
const STYLE_FIELDS = [
  ['Font family', 'font-family'], ['Font size', 'font-size'], ['Line height', 'line-height'],
  ['Text color', 'color'], ['Background', 'background-color'], ['Alignment', 'text-align'],
  ['Padding', 'padding'], ['Margin', 'margin'], ['Width', 'width'], ['Height', 'height'],
];
const OUTLOOK_CTA_NOTE = 'This template also has an Outlook-only button. If it is the same button, update its matching text or link in HTML.';
const IMG_FIELDS = [['Image URL', 'src'], ['Alternative text', 'alt'], ['Image width attribute', 'width'], ['Image height attribute', 'height']];

function allowedUrl(value, name) {
  try {
    const url = new URL(value, 'https://newsletter.invalid/');
    return ['https:', 'http:'].includes(url.protocol) ||
      (name === 'href' && ['mailto:', 'tel:'].includes(url.protocol)) ||
      (name === 'src' && /^data:image\/(?:png|jpeg|gif|webp|avif);/i.test(value));
  } catch {
    return false;
  }
}

function PropertyField({ label, property, value, onSave }) {
  return (
    <label className="block min-w-0 text-xs text-slate-700">
      {label}
      <input
        aria-label={label}
        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
        defaultValue={value}
        onBlur={(event) => {
          if (event.currentTarget.value !== value) onSave(property, event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'Escape') { event.currentTarget.value = value; event.currentTarget.blur(); }
        }}
      />
    </label>
  );
}

export default function NewsletterPreview({ html, onHtmlChange, onUndo, onRedo }) {
  const identifier = useId();
  const [viewport, setViewport] = useState('desktop');
  const [remote, setRemote] = useState(false);
  const [editing, setEditing] = useState(true);
  const [inspector, setInspector] = useState(false);
  const [addingImage, setAddingImage] = useState(false);
  const [insertingImage, setInsertingImage] = useState(false);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('');
  const [revision, setRevision] = useState(0);
  const frameRef = useRef(null);
  const runtime = useRef(null);
  const reactModel = useMemo(() => {
    const live = runtime.current;
    if (live && live.source === html && live.model.remote === remote && live.revision === revision) return live.model;
    return renderNewsletterPreview(html, identifier, remote);
  }, [html, identifier, remote, revision]);

  const mode = useRef(editing);
  const send = useRef(onHtmlChange);
  const undo = useRef(onUndo);
  const redo = useRef(onRedo);
  const recover = useRef(null);
  send.current = onHtmlChange;
  undo.current = onUndo;
  redo.current = onRedo;

  function setEditable(doc, enabled) {
    if (!doc?.body) return;
    // Chromium's contenteditable attribute changes line wrapping and can
    // expand tables. The iframe's designMode enables caret/input events
    // without adding UA layout styles to the newsletter's elements.
    doc.designMode = enabled ? 'on' : 'off';
  }

  useEffect(() => {
    mode.current = editing;
    setEditable(runtime.current?.doc, editing);
    if (!editing) {
      runtime.current?.doc.getSelection()?.removeAllRanges();
      setSelected(null);
    }
  }, [editing]);

  useEffect(() => () => runtime.current?.cleanup(), []);

  function rememberView(live, elementIndex = selected?.index, caret = null) {
    const win = live.doc.defaultView;
    recover.current = { x: win?.scrollX ?? 0, y: win?.scrollY ?? 0, elementIndex, caret };
  }

  function rebuild(live, elementIndex, caret) {
    rememberView(live, elementIndex, caret);
    setRevision((n) => n + 1);
  }

  function choose(live, index) {
    const element = live.binding.elementNodes.get(index);
    if (!element) { setSelected(null); return; }
    setSelected({ index, element, model: live.model });
  }

  function bindPreview() {
    runtime.current?.cleanup();
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body) {
      runtime.current = null;
      setSelected(null);
      return;
    }
    const model = reactModel;
    const binding = bindNewsletterNodes(doc, model);
    const live = { doc, model, binding, source: model.source, revision, cleanup: () => {} };
    runtime.current = live;
    let composing = null;
    let writing = false;

    function selectElement(event) {
      event.preventDefault(); // imported links and forms never navigate
      if (!mode.current) return;
      let target = event.target;
      while (target && !binding.byElement.has(target)) target = target.parentElement;
      choose(live, binding.byElement.get(target));
      setStatus('');
    }

    function placeCaret(entry, offset) {
      const selection = doc.getSelection();
      if (entry?.node.isConnected) selection?.setPosition(entry.node, entry.prefix.length + offset);
    }

    function apply(selection, insert, reset = false) {
      if (!selection || !mode.current) return;
      const { runs, start, end } = selection;
      const first = runs[0];
      const edits = runs.map((entry, index) => ({
        entry,
        text: (index === 0 ? entry.text.slice(0, start) + insert : '') +
          (index === runs.length - 1 ? entry.text.slice(end) : ''),
      }));
      const updated = applyNewsletterCopy(live.source, binding, edits);
      if (updated !== live.source) {
        live.source = updated;
        if (!reset) {
          writing = true;
          for (const { entry } of edits) entry.node.data = entry.prefix + entry.text + entry.suffix;
          placeCaret(first, start + insert.length);
          writing = false;
        }
        send.current(updated);
        if (first.node.parentElement?.closest('a') && /<v:roundrect\b/i.test(updated)) setStatus(OUTLOOK_CTA_NOTE);
      }
      if (reset) {
        const caret = first.text ? { start: first.start, offset: start + insert.length } : null;
        rebuild(live, binding.byElement.get(first.node.parentElement), caret);
      }
    }

    function copySelection() {
      const selection = selectedNewsletterCopy(doc, binding);
      if (!selection) setStatus('Click inside a text block to type. Use the HTML editor to change newsletter structure.');
      return selection;
    }

    function beforeinput(event) {
      if (event.isComposing || composing) return;
      if (!event.cancelable) return;
      event.preventDefault();
      if (!mode.current) return;
      if (event.inputType === 'historyUndo') { undo.current?.(); return; }
      if (event.inputType === 'historyRedo') { redo.current?.(); return; }
      const selection = copySelection();
      if (!selection) return;
      const type = event.inputType;
      if (type === 'insertText' || type === 'insertReplacementText') {
        if (typeof event.data === 'string') apply(selection, event.data.replace(/[\r\n]/g, ' '));
      } else if (type.startsWith('delete')) {
        if (selection.collapsed) {
          const entry = selection.runs[0];
          const target = event.getTargetRanges?.()[0];
          const inside = target?.startContainer === entry.node && target.endContainer === entry.node;
          const bounded = (n) => Math.max(0, Math.min(entry.text.length, n - entry.prefix.length));
          if (inside) {
            selection.start = bounded(target.startOffset);
            selection.end = bounded(target.endOffset);
          } else {
            [selection.start, selection.end] = deletionOffsets(entry.text, selection.start, type.endsWith('Backward') ? 'backward' : 'forward');
          }
        }
        apply(selection, '');
      } else if (type === 'insertParagraph' || type === 'insertLineBreak') {
        // A real break needs a source tag; don't silently change Outlook layout.
        setStatus('Use the HTML editor for new paragraphs or line breaks.');
      }
    }

    function paste(event) {
      event.preventDefault();
      const selection = copySelection();
      const plain = event.clipboardData?.getData('text/plain');
      if (selection && plain) apply(selection, plain.replace(/[\t\r\n]+/g, ' '));
    }

    function cut(event) {
      const selection = copySelection();
      if (!selection || selection.collapsed || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', doc.getSelection().toString());
      apply(selection, '');
    }

    function keydown(event) {
      if (!mode.current) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) redo.current?.();
        else undo.current?.();
      } else if ((event.ctrlKey || event.metaKey) && key === 'a') {
        const entry = binding.byNode.get(doc.getSelection()?.anchorNode);
        if (!entry) return;
        event.preventDefault();
        doc.getSelection().setBaseAndExtent(entry.node, entry.prefix.length,
          entry.node, entry.prefix.length + entry.text.length);
      } else if (event.key === 'Enter' && event.target.closest?.('a,button,input,select,textarea')) {
        event.preventDefault();
      }
    }

    function compositionstart() { composing = copySelection(); }
    function compositionend(event) {
      if (composing && event.data) apply(composing, event.data, true);
      else rebuild(live, undefined, null);
      composing = null;
    }
    function input(event) {
      // Autocorrect/IME can cause non-cancelable native edits. Rebuild from
      // source if anything ran outside the controlled editing path.
      if (!writing && !composing && !event.isComposing) rebuild(live, undefined, null);
    }

    const no = (event) => event.preventDefault();
    const handlers = { click: selectElement, auxclick: no, submit: no, drop: no, dragstart: no,
      beforeinput, input, paste, cut, keydown, compositionstart, compositionend };
    for (const [type, handler] of Object.entries(handlers)) doc.addEventListener(type, handler, true);
    live.cleanup = () => {
      for (const [type, handler] of Object.entries(handlers)) doc.removeEventListener(type, handler, true);
    };
    setEditable(doc, mode.current);
    const saved = recover.current;
    recover.current = null;
    if (saved) {
      doc.defaultView.scrollTo(saved.x, saved.y);
      choose(live, saved.elementIndex);
      if (saved.caret) {
        doc.body.focus({ preventScroll: true });
        placeCaret(binding.entries.find(({ start }) => start === saved.caret.start), saved.caret.offset);
      }
    } else setSelected(null);
  }

  const live = runtime.current;
  const target = editing && selected?.model === live?.model ? selected?.element : null;
  const properties = target?.localName === 'img' ? IMG_FIELDS : target?.localName === 'a' ? [['Link URL', 'href']] : [];

  function save(property, value, attribute = false) {
    const current = runtime.current;
    if (!target || current?.model !== selected.model) return;
    const element = current.binding.elements[selected.index];
    const clean = value.trim();
    if (attribute && ((['href', 'src'].includes(property) && clean && !allowedUrl(clean, property)) ||
        (['width', 'height'].includes(property) && clean && !/^\d+%?$/.test(clean)))) {
      setStatus('That URL or dimension is not valid. Nothing changed.');
      return;
    }

    let updated = current.source;
    if (attribute) updated = updateNewsletterAttribute(current.source, element, property, clean);
    else {
      const important = /\s*!important\s*$/i.test(clean);
      const css = clean.replace(/\s*!important\s*$/i, '').trim();
      if (!css || !current.doc.defaultView.CSS.supports(property, css) || /[{};]/.test(css)) {
        setStatus('Enter a valid CSS value, such as 16px, #174d33 or center.');
        return;
      }
      const existing = target.getAttribute('style') ?? '';
      const addSeparator = existing.trim() && !existing.trimEnd().endsWith(';') ? ';' : '';
      const priority = important || target.style.getPropertyPriority(property) === 'important' ? ' !important' : '';
      updated = updateNewsletterAttribute(current.source, element, 'style', `${existing}${addSeparator} ${property}: ${css}${priority};`);
    }
    if (updated !== current.source) {
      rememberView(current, selected.index);
      send.current(updated);
      setStatus(property === 'href' && /<v:roundrect\b/i.test(updated) ? OUTLOOK_CTA_NOTE : 'Updated the selected element.');
    }
  }

  function format(property, value, alternative) {
    if (!target) { setStatus('Click an element in the preview first.'); return; }
    const computed = target.ownerDocument.defaultView.getComputedStyle(target).getPropertyValue(property);
    const selectedValue = property === 'font-weight' ? parseInt(computed, 10) >= 600 : computed.includes(value);
    save(property, selectedValue ? alternative : value);
  }

  async function insertImage(event) {
    event.preventDefault();
    const current = runtime.current;
    if (!current) return;
    const capturedSource = current.source;
    const form = new FormData(event.currentTarget);
    const file = form.get('image-file');
    const chosen = target?.localName === 'img' ? target : target?.closest(IMAGE_CONTAINER);
    const index = current.binding.byElement.get(chosen);
    const item = index == null ? null : current.binding.elements[index];
    const location = newsletterImageInsertionPoint(capturedSource, item);
    if (location < 0) { setStatus('Choose the insertion point again. No image was added.'); return; }
    setInsertingImage(true);
    try {
      const url = file?.size ? await readNewsletterImage(file) : newsletterImageSource(form.get('image-url'));
      if (!url) throw new Error('Enter an HTTPS image URL or choose an image file.');
      if (runtime.current !== current || current.source !== capturedSource) {
        throw new Error('The newsletter changed while reading the image. Choose its insertion point again.');
      }
      const limit = imageSpace(chosen ?? current.doc.body, width);
      let natural = 0;
      if (url.startsWith('data:')) {
        const image = new current.doc.defaultView.Image();
        image.src = url;
        await image.decode();
        natural = image.naturalWidth;
      }
      if (runtime.current !== current || current.source !== capturedSource) {
        throw new Error('The newsletter changed while reading the image. Choose its insertion point again.');
      }
      const pixels = fittedImageWidth(form.get('image-width'), limit, natural);
      const markup = buildNewsletterImage(url, String(form.get('image-alt') ?? ''), pixels);
      if (!markup) throw new Error('Could not insert this image.');
      const updated = capturedSource.slice(0, location) + markup + capturedSource.slice(location);
      rememberView(current, undefined);
      setAddingImage(false);
      send.current(updated);
      setStatus(url.startsWith('https:') && !remote
        ? 'Image added. Turn on Load external assets to see it in the preview.'
        : 'Image added. It will shrink to fit on narrower screens.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not add the image.');
    } finally {
      setInsertingImage(false);
    }
  }

  function fitSelectedImage() {
    const current = runtime.current;
    if (target?.localName !== 'img' || current?.model !== selected.model) return;
    const original = current.source;
    const cap = imageSpace(target.parentElement, width);
    const preferred = target.getAttribute('width');
    const natural = target.naturalWidth;
    const preferredPixels = /^\d+$/.test(preferred ?? '') ? Number(preferred) : 0;
    const pixels = fittedImageWidth(preferredPixels, cap, natural);
    const existing = target.getAttribute('style')?.trim() ?? '';
    const separator = existing && !existing.endsWith(';') ? ';' : '';
    let updated = updateNewsletterAttribute(original, current.binding.elements[selected.index], 'style',
      `${existing}${separator} width:100% !important;min-width:0 !important;max-width:${pixels}px !important;height:auto !important;`);
    updated = updateNewsletterAttribute(updated, mapNewsletterElements(updated)[selected.index], 'width', String(pixels));
    updated = updateNewsletterAttribute(updated, mapNewsletterElements(updated)[selected.index], 'height', null);
    if (updated !== original) {
      rememberView(current, selected.index);
      send.current(updated);
      setStatus('The selected image now shrinks to fit without stretching.');
    }
  }

  function selectParent() {
    if (!target || !live) return;
    let parent = target.parentElement;
    while (parent && !live.binding.byElement.has(parent)) parent = parent.parentElement;
    if (parent) choose(live, live.binding.byElement.get(parent));
  }

  const width = VIEW_WIDTHS[viewport];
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
          <Button size="sm" variant={editing ? 'default' : 'outline'} aria-pressed={editing} onClick={() => setEditing(!editing)}>Edit in preview</Button>
          <Button size="sm" variant="ghost" onClick={onUndo}>Undo</Button>
          <Button size="sm" variant="ghost" onClick={onRedo}>Redo</Button>
          <label className="flex items-center gap-1.5 text-xs text-slate-700">
            <input type="checkbox" checked={remote} onChange={(event) => {
              if (live) rememberView(live);
              setRemote(event.target.checked);
            }} />
            Load external assets
          </label>
        </div>
        {editing && (
          <div className="flex flex-wrap items-center gap-1 pt-1.5" role="group" aria-label="Format selected element">
            <Button size="sm" variant="outline" aria-label="Bold" onClick={() => format('font-weight', 'bold', 'normal')}><b>B</b></Button>
            <Button size="sm" variant="outline" aria-label="Italic" onClick={() => format('font-style', 'italic', 'normal')}><i>I</i></Button>
            <Button size="sm" variant="outline" aria-label="Underline" onClick={() => format('text-decoration', 'underline', 'none')}><u>U</u></Button>
            <Button size="sm" variant="outline" aria-expanded={addingImage} onClick={() => setAddingImage(!addingImage)}>Add image</Button>
            {target?.localName === 'img' && <Button size="sm" variant="outline" onClick={fitSelectedImage}>Fit image</Button>}
            <Button size="sm" variant="outline" aria-expanded={inspector} onClick={() => setInspector(!inspector)}>Element settings</Button>
            {target && <span className="text-xs text-slate-600">Selected: &lt;{target.localName}&gt;{target.id ? ` #${target.id}` : ''}</span>}
            {target && <Button size="sm" variant="ghost" onClick={selectParent}>Select parent</Button>}
          </div>
        )}
        {editing && addingImage && (
          <form onSubmit={insertImage} className="mt-2 grid grid-cols-2 items-end gap-2 rounded border bg-white p-2 text-xs lg:grid-cols-5">
            <label>HTTPS image URL<input name="image-url" type="url" className="mt-1 block w-full rounded border p-1" /></label>
            <label>Or upload a file<input name="image-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" className="mt-1 block w-full rounded border p-1" /></label>
            <label>Alternative text<input name="image-alt" className="mt-1 block w-full rounded border p-1" /></label>
            <label>Maximum width (px)<input name="image-width" type="number" min="1" className="mt-1 block w-full rounded border p-1" /></label>
            <Button size="sm" type="submit" disabled={insertingImage}>{insertingImage ? 'Reading image…' : 'Insert image'}</Button>
          </form>
        )}
        {editing && inspector && (
          target
            ? <div key={`${selected.index}:${reactModel.source}`} className="mt-2 grid max-h-40 grid-cols-2 gap-2 overflow-auto sm:grid-cols-3 xl:grid-cols-4">
                {STYLE_FIELDS.map(([label, property]) => <PropertyField key={property} label={label} property={property}
                  value={target.style.getPropertyValue(property) || target.ownerDocument.defaultView.getComputedStyle(target).getPropertyValue(property)}
                  onSave={save} />)}
                {properties.map(([label, property]) => <PropertyField key={property} label={label} property={property}
                  value={target.getAttribute(property) ?? ''} onSave={(name, value) => save(name, value, true)} />)}
              </div>
            : <p className="pt-1 text-xs text-slate-600">Click a text block, image or table cell to edit its settings.</p>
        )}
        <p className="pt-1 text-xs text-slate-600">
          {editing ? 'Click the newsletter and type. Change styles, spacing, links and images above. Edit table structure and Outlook-only markup in HTML.'
            : 'Browser view of the newsletter. Email clients, including classic Outlook, can render the same HTML differently.'}
        </p>
        {status && <p role="status" className="pt-1 text-xs text-slate-600">{status}</p>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-2">
        <div className="mx-auto h-full min-h-40" style={{ width }}>
          <iframe
            key={revision}
            ref={frameRef}
            title="Newsletter preview"
            srcDoc={reactModel.html}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            width={width}
            className="block h-full border-0 bg-white"
            onLoad={bindPreview}
          />
        </div>
      </div>
    </section>
  );
}
