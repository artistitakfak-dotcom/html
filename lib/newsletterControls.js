import { escapeNewsletterText } from './newsletterHtml.js';

const attr = (value) => escapeNewsletterText(String(value)).replaceAll('"', '&quot;');
const color = (value) => /^#[\da-f]{6}$/i.test(value) ? value : null;

export function newsletterLinkUrl(value) {
  const raw = String(value ?? '').trim();
  if (/^#[\w.-]+$/.test(raw)) return raw;
  if (/^\{\{[^{}]+\}\}$|^\*\|[^|]+\|\*$|^%%[^%]+%%$/.test(raw)) return raw;
  if (/[\u0000-\u0020\u007f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) && url.pathname !== '' ? raw :
      (['http:', 'https:'].includes(url.protocol) && url.hostname ? raw : null);
  } catch { return null; }
}

export function buildNewsletterInsert(kind, fields = {}) {
  const label = String(fields.label ?? '').trim();
  const href = newsletterLinkUrl(fields.url);
  if (kind === 'link' || kind === 'button') {
    if (!label || !href) return null;
    if (kind === 'link') return `<a href="${attr(href)}">${escapeNewsletterText(label)}</a>`;
    const bg = color(fields.background) || '#155E38';
    const fg = color(fields.foreground) || '#FFFFFF';
    return `<table role="presentation" border="0" cellspacing="0" cellpadding="0"><tbody><tr><td align="center" bgcolor="${bg}" style="background-color:${bg};border-radius:4px;mso-padding-alt:12px 20px;"><a href="${attr(href)}" style="display:inline-block;padding:12px 20px;font-family:Arial,sans-serif;font-size:16px;line-height:20px;font-weight:bold;color:${fg};text-decoration:none;">${escapeNewsletterText(label)}</a></td></tr></tbody></table>`;
  }
  if (kind === 'heading' || kind === 'paragraph') {
    if (!label) return null;
    const tag = kind === 'heading' && /^h[1-4]$/.test(fields.level) ? fields.level : kind === 'heading' ? 'h2' : 'p';
    return `<${tag} style="margin:0 0 12px;">${escapeNewsletterText(label)}</${tag}>`;
  }
  if (kind === 'list' || kind === 'ordered') {
    const lines = label.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 50);
    if (!lines.length) return null;
    const tag = kind === 'ordered' ? 'ol' : 'ul';
    const tint = color(fields.foreground);
    return `<${tag} style="margin:0 0 12px;padding-left:24px;">${lines.map(line => tint
      ? `<li style="color:${tint};"><span style="color:inherit;">${escapeNewsletterText(line)}</span></li>`
      : `<li>${escapeNewsletterText(line)}</li>`).join('')}</${tag}>`;
  }
  if (kind === 'divider') return '<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tbody><tr><td aria-hidden="true" style="border-top:1px solid #CBD5E1;font-size:0;line-height:0;">&nbsp;</td></tr></tbody></table>';
  if (kind === 'table') {
    const rows = Number(fields.rows), cols = Number(fields.columns);
    if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || rows > 12 || cols < 1 || cols > 6) return null;
    const cells = Array.from({ length: cols }, (_, i) => {
      const width = (i === cols - 1 ? 100 - Math.floor(100 / cols) * (cols - 1) : Math.floor(100 / cols)) + '%';
      return `<td width="${width}" valign="top" style="width:${width};padding:8px;vertical-align:top;overflow-wrap:anywhere;">Cell</td>`;
    }).join('');
    const borders = 'width="100%" border="0" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;table-layout:fixed;"';
    return `<table role="presentation" ${borders}><tbody>${`<tr>${cells}</tr>`.repeat(rows)}</tbody></table>`;
  }
  return null;
}
