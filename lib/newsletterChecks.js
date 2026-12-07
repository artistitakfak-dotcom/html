import { mapNewsletterElements, mapNewsletterText } from './newsletterHtml.js';

export const NEWSLETTER_CHECK_WIDTHS = [375, 800];
const PLACEHOLDER = /\{\{[^{}\n]+\}\}|\[\[[^\]\n]+\]\]|%%[\w.:-]+%%|\[(?:link|url|image|alt text|button text|headline|subject|name)\]|\blorem ipsum\b/i;
const HTML_WS = /[\t\n\f\r ]+/g;
const ENTITIES = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"', colon: ':', tab: '\t', newline: '\n' };
const ATTR = /([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/g;

function decode(value) {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (raw, d, h, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? raw;
    const n = d ? Number(d) : parseInt(h, 16);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd';
  });
}

export function newsletterAttributes(element) {
  const values = Object.create(null);
  for (const match of element.raw.slice(element.insertAt - element.start, -1).matchAll(ATTR)) {
    const [, key, doubleValue, singleValue, bareValue] = match;
    const name = key.toLowerCase();
    if (!Object.hasOwn(values, name)) values[name] = decode(doubleValue ?? singleValue ?? bareValue ?? '');
  }
  return values;
}

function outlookButtonLinks(source) {
  // Inspect only closed, downlevel-hidden Outlook comments and explicitly
  // linked VML rounded rectangles. Never infer the equivalent HTML button.
  const regions = /<!--\s*\[if\s+([^\]]+)\]\s*>([\s\S]*?)<!\s*\[endif\]\s*-->/gi;
  const rounded = /<v:roundrect(?=[\t\n\f\r />])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const links = [];
  for (const match of source.matchAll(regions)) {
    const [, condition, inside] = match;
    if (!/^\(?\s*(?:(?:lte|lt|gte|gt)\s+)?mso(?:\s+\d+)?\s*\)?$/i.test(condition.trim())) continue;
    const openEnd = match[0].indexOf('>');
    for (const vml of inside.matchAll(rounded)) {
      const attrs = newsletterAttributes({ raw: vml[0], start: 0, insertAt: '<v:roundrect'.length });
      if (!attrs.href || PLACEHOLDER.test(attrs.href)) continue;
      const url = parsedUrl(attrs.href);
      if (!['http:', 'https:'].includes(url?.protocol)) continue;
      links.push({ url: url.href, start: match.index + openEnd + 1 + vml.index });
    }
  }
  return links;
}

function newIssue(source, code, message, start = null, severity = 'warning') {
  const line = start === null ? null : source.slice(0, start).split(/\r\n|\r|\n/).length;
  return { code, message, start, line, severity };
}

function parsedUrl(value) {
  const cleaned = value.trim().replace(/[\t\n\r]/g, '');
  if (!/^[a-z][a-z\d+.-]*:/i.test(cleaned)) return null;
  try { return new URL(cleaned); } catch { return null; }
}

/** Inspect the authored source only. External URLs are never fetched. */
export function checkNewsletterContent(source) {
  const issues = [];
  const counts = { anchors: 0, externalLinks: 0, images: 0, hostedImages: 0 };
  if (!source.trim()) {
    return { counts, issues: [newIssue(source, 'empty', 'Add some newsletter HTML before exporting.', null, 'error')] };
  }
  const els = mapNewsletterElements(source).map((element) => ({ element, attrs: newsletterAttributes(element) }));
  const ids = new Set();
  const standardUrls = new Set();
  for (const { element, attrs } of els) {
    if (attrs.id) ids.add(attrs.id);
    if (element.name === 'a' && attrs.name) ids.add(attrs.name);
  }
  const add = (code, message, start, severity) => issues.push(newIssue(source, code, message, start, severity));
  for (const { element, attrs } of els) {
    const { name, start } = element;
    const href = attrs.href?.trim() ?? '';
    if (name === 'a' && !((attrs.name || attrs.id) && !Object.hasOwn(attrs, 'href'))) {
      counts.anchors++;
      if (PLACEHOLDER.test(href)) {
        add('link-placeholder', 'Review the placeholder in this link before sending. It may be a CRM merge field.', start);
      } else if (!href || href === '#') {
        add('missing-link', 'This link has no destination.', start, 'error');
      } else if (href.startsWith('#')) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* leave encoded */ }
        if (!ids.has(id)) add('broken-anchor', 'This link points to an anchor that is missing from the HTML.', start, 'error');
      } else {
        const url = parsedUrl(href);
        if (!url || !['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)
          || (['mailto:', 'tel:'].includes(url.protocol) && !url.pathname.trim())) {
          add('invalid-link', 'Use a full https:// link, a mailto: or tel: link, or an existing #anchor.', start, 'error');
        } else if (['http:', 'https:'].includes(url.protocol)) {
          counts.externalLinks++;
          standardUrls.add(url.href);
          if (url.protocol === 'http:') add('http-link', 'This link uses HTTP. Prefer HTTPS when the destination supports it.', start);
        }
      }
    }
    if (name !== 'img') continue;
    counts.images++;
    const src = attrs.src?.trim() ?? '';
    if (!Object.hasOwn(attrs, 'alt')) add('missing-alt', 'This image has no alt attribute. Add a description, or use alt="" for decoration.', start);
    else if (PLACEHOLDER.test(attrs.alt)) add('alt-placeholder', 'Review the placeholder in this image’s alt text.', start);
    const url = parsedUrl(src);
    if (!src) add('missing-image', 'This image has no source.', start, 'error');
    else if (PLACEHOLDER.test(src)) add('image-placeholder', 'Review the placeholder in this image URL before sending.', start);
    else if (!url || !['http:', 'https:', 'data:', 'cid:'].includes(url.protocol)) {
      add('nonportable-image', 'This image does not have a portable source. Use a full HTTPS image URL.', start, 'error');
    } else if (url.protocol === 'data:') {
      if (!/^data:image\/[\w.+-]+(?:[;,])/i.test(src)) add('invalid-embedded-image', 'This data URL does not identify an image.', start, 'error');
      else add('embedded-image', 'Some mail clients strip embedded data images. Prefer a hosted HTTPS image for email.', start);
    } else if (url.protocol === 'cid:') {
      add('cid-image', 'The sending platform must attach a matching image for this CID reference.', start);
    } else {
      counts.hostedImages++;
      if (url.protocol === 'http:') add('http-image', 'This image uses HTTP. Use HTTPS to reduce image blocking.', start);
    }
  }
  // Only report a missing shared URL when there is also a standard web
  // link for comparison. Custom tracking or an Outlook-only action can
  // be intentional, so this is a review note, not an error or auto-fix.
  if (standardUrls.size) {
    for (const link of outlookButtonLinks(source)) {
      if (standardUrls.has(link.url)) continue;
      issues.push({
        ...newIssue(source, 'outlook-link-review',
          'An Outlook-only VML button uses a URL not found on standard HTML links. Verify that the different link is intentional.',
          link.start),
        previewLocatable: false,
      });
    }
  }
  for (const run of mapNewsletterText(source)) {
    if (PLACEHOLDER.test(decode(run.raw).replace(HTML_WS, ' '))) {
      add('copy-placeholder', 'Review this placeholder or sample copy before sending. It may be an intentional merge field.', run.start);
    }
  }
  return { counts, issues: issues.sort((a, b) => a.start - b.start) };
}

/** Verify actual browser measurements, not a blanket claim about mail clients. */
export function checkNewsletterLayout(source, doc, model, viewportWidth) {
  const issues = [];
  if (!doc?.body || !doc.documentElement) {
    return [newIssue(source, 'layout-unavailable', `Could not measure the ${viewportWidth}px preview.`, null, 'error')];
  }
  const px = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth, viewportWidth);
  const overflow = px - viewportWidth;
  const attr = `data-${model.marker}`.toLowerCase();
  if (overflow > 2) {
    const candidates = [...doc.querySelectorAll(`[${attr}]`)].map((node) => {
      const rect = node.getBoundingClientRect();
      const computed = doc.defaultView.getComputedStyle(node);
      return { element: model.elements[Number(node.getAttribute(attr))], rect, visibility: computed.visibility };
    }).filter(({ rect, visibility }) => rect.width > 0 && rect.height > 0 && visibility !== 'hidden' && rect.right > viewportWidth + 2);
    // Prefer the deepest similarly wide authored element over an outer wrapper.
    const target = candidates.sort((a, b) => b.rect.right - a.rect.right || b.element?.start - a.element?.start)[0]?.element;
    const view = viewportWidth < 500 ? 'Mobile' : 'Desktop';
    issues.push(newIssue(source, 'layout-overflow',
      `${view} (${viewportWidth}px): content extends about ${Math.ceil(overflow)}px past the preview. Check fixed widths and long unbroken text.`,
      target?.start ?? null));
  }
  return issues;
}
