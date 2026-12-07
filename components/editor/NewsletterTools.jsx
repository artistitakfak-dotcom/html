'use client';

import { Button } from '@/components/ui/button';

const kinds = [
  ['link', 'Add link'], ['button', 'Add button'], ['heading', 'Add heading'],
  ['paragraph', 'Add paragraph'], ['list', 'Bullet list'], ['ordered', 'Numbered list'],
  ['table', 'Add table'], ['divider', 'Add divider'],
];

export function NewsletterTools({ onStyle, onInsert, onPageBackground, selectionKind, onTableAction, onRemoveLink, onEditButton, customizableTable, selectedCell, fontSize, fontFamily, colors }) {
  return <>
    <div className="flex flex-wrap items-end gap-2 pt-1.5" role="group" aria-label="Newsletter style tools">
      <label className="grid text-xs">Font family
        <select aria-label="Choose font family" className="h-8 rounded border bg-white px-1" value={fontFamily || ''} onChange={e => { if (e.target.value) onStyle('font-family',e.target.value); }}>
          <option value="">Current / custom</option><option value="Arial, sans-serif">Arial</option>
          <option value="Verdana, sans-serif">Verdana</option><option value="Tahoma, sans-serif">Tahoma</option>
          <option value="Georgia, serif">Georgia</option><option value="'Times New Roman', serif">Times New Roman</option>
          <option value="'Courier New', monospace">Courier New</option>
        </select>
      </label>
      <label className="grid text-xs">Font size
        <select aria-label="Choose font size" className="h-8 rounded border bg-white px-1" value={fontSize || ''} onChange={e => { if (e.target.value) onStyle('font-size',e.target.value); }}>
          <option value="">Current / custom</option>{[10,12,14,16,18,20,22,24,28,32,36,48].map(n => <option key={n} value={n+'px'}>{n} px</option>)}
        </select>
      </label>
      <label className="grid text-xs">Alignment
        <select aria-label="Choose alignment" className="h-8 rounded border bg-white px-1" defaultValue="" onChange={e => { if (e.target.value) onStyle('text-align',e.target.value); e.target.value=''; }}>
          <option value="">Choose…</option>{['left','center','right','justify'].map(n => <option key={n}>{n}</option>)}
        </select>
      </label>
      <Color label="Text color" initial={colors?.text || "#111827"} apply={v => onStyle('color', v)} />
      <Color label="Block background" initial={colors?.block} apply={v => onStyle('background-color', v)} />
      <Color label="Page background" initial={colors?.page} apply={onPageBackground} />
    </div>
    <div className="flex flex-wrap items-center gap-1 pt-1.5" role="group" aria-label="Newsletter insert tools">
      {kinds.map(([kind, label]) => <Button key={kind} type="button" size="sm" variant="outline" onClick={() => onInsert(kind)}>{label}</Button>)}
      {selectionKind === 'image' && <Button type="button" size="sm" variant="outline" onClick={() => onInsert('image-link')}>Link image</Button>}
      {['link','linked-image'].includes(selectionKind) && <>
        <Button type="button" size="sm" variant="outline" onClick={onEditButton}>Edit button or link</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onRemoveLink}>Remove link</Button>
      </>}
      {customizableTable && ['add-row','remove-row','add-column','remove-column', ...(selectedCell ? ['merge-right','merge-down','split-cell'] : [])].map(op => <Button key={op} size="sm" variant="outline" onClick={() => onTableAction(op)}>{op.replace(/^./,s=>s.toUpperCase()).replace('-', ' ')}</Button>)}
    </div>
  </>;
}

function Color({ label, initial='#ffffff', apply }) {
  return <label className="grid text-xs">{label}<input type="color" aria-label={label} key={initial}
    defaultValue={initial} className="h-8 w-full min-w-10 rounded border bg-white"
    onBlur={e => { if (e.target.value !== e.target.defaultValue) { const value=e.target.value; e.target.defaultValue=value; apply(value); } }}
    onKeyDown={e => { if(e.key==='Enter') e.target.blur(); }} /></label>;
}

export function NewsletterInsertForm({ kind, onSubmit, onCancel, selectedText='', editLink=null }) {
  const isList = ['list','ordered'].includes(kind);
  const isAction = ['link','button','edit-link','image-link','edit-image-link'].includes(kind);
  const isImageLink = ['image-link','edit-image-link'].includes(kind);
  const title = kind==='edit-link' ? 'Edit button or link' : isImageLink ? 'Image link' : kinds.find(([key]) => key===kind)?.[1];
  return <form aria-label={title} onSubmit={onSubmit} className="mt-2 flex flex-wrap items-end gap-2 rounded border bg-white p-2 text-xs">
    {kind==='table' ? <>
      <Field name="rows" label="Rows" type="number" min="1" max="12" defaultValue="2" required />
      <Field name="columns" label="Columns" type="number" min="1" max="6" defaultValue="2" required />
    </> : isList ? <label>One list item per line<textarea className="block rounded border p-1" name="label" rows={2} required defaultValue={selectedText} /></label> :
      !isImageLink && <Field name="label" label={isAction ? 'Display text' : 'Text'} defaultValue={editLink?.label ?? selectedText} required />}
    {isAction && <Field name="url" label="Destination URL" defaultValue={editLink?.url ?? ''} placeholder="https://…" required />}
    {kind==='heading' && <label>Heading level<select name="level" className="block rounded border p-1" defaultValue="h2">{['h1','h2','h3','h4'].map(n => <option key={n} value={n}>{n.toUpperCase()}</option>)}</select></label>}
    {kind==='button' && <><Field name="background" label="Button color" type="color" defaultValue="#155e38" /><Field name="foreground" label="Button text color" type="color" defaultValue="#ffffff" /></>}
    {isList && <Field name="foreground" label="List marker color" type="color" defaultValue="#111827" />}
    <Button size="sm" type="submit">{kind.startsWith('edit-') ? 'Apply changes' : 'Insert'}</Button>
    <Button size="sm" type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
  </form>;
}

function Field({ label, ...props }) {
  return <label className="block">{label}<input className="block rounded border p-1" {...props} /></label>;
}
