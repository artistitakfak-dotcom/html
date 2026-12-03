import { escapeNewsletterText } from './newsletterHtml.js';

const MAX_SOURCE_BYTES = 3 * 1024 * 1024;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

export function newsletterImageSource(value, { allowHttp = false } = {}) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (DATA_IMAGE.test(clean)) return clean;
  try {
    const url = new URL(clean);
    if ((url.protocol === 'https:' || (allowHttp && url.protocol === 'http:')) && !url.username && !url.password) return clean;
  } catch { /* use the same validation message for invalid URLs */ }
  return '';
}

export function fittedImageWidth(requested, limit, natural = 0) {
  const cap = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 700;
  const preferred = Number(requested);
  return Math.max(1, Math.floor(Math.min(cap, preferred > 0 ? preferred : natural > 0 ? natural : cap)));
}

export function responsiveImageStyle(width) {
  return `display:block;width:100%;max-width:${width}px;height:auto;`;
}

export function buildNewsletterImage(source, alt, width, options) {
  const url = newsletterImageSource(source, options);
  if (!url || !Number.isInteger(width) || width < 1) return '';
  const attr = (value) => escapeNewsletterText(value).replaceAll('"', '&quot;');
  return `<img src="${attr(url)}" alt="${attr(alt || '')}" width="${width}" style="${responsiveImageStyle(width)}">`;
}

export function imageSpace(element, frameWidth) {
  if (!element?.ownerDocument) return frameWidth;
  const win = element.ownerDocument.defaultView;
  let limit = frameWidth;
  for (let it = element; it && it !== element.ownerDocument.documentElement; it = it.parentElement) {
    if (it.localName === 'img') continue;
    const css = win.getComputedStyle(it);
    if (['inline', 'none', 'contents', 'table-row', 'table-row-group'].includes(css.display)) continue;
    const inner = it.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0);
    if (inner > 0) limit = Math.min(inner, limit);
    const max = /^(\d+(?:\.\d+)?)px$/.exec(css.maxWidth);
    if (max && Number(max[1]) > 0) limit = Math.min(Number(max[1]), limit);
    const declared = /^(\d+)$/.exec(it.getAttribute('width') ?? '');
    if (declared && Number(declared[1]) > 0) limit = Math.min(Number(declared[1]), limit);
  }
  return limit;
}

export function readNewsletterImage(file) {
  if (!file || file.size > MAX_SOURCE_BYTES || !/^image\/(?:png|jpeg|gif|webp|avif)$/i.test(file.type)) {
    return Promise.reject(new Error('Choose a PNG, JPEG, GIF, WebP or AVIF file of up to 3 MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result), { once: true });
    reader.addEventListener('error', () => reject(new Error('Could not read the image file.')), { once: true });
    reader.readAsDataURL(file);
  });
}
