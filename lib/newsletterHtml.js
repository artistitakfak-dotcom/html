// These operations edit source ranges rather than serializing a browser-owned
// DOM. A browser normalizes email markup, even when no visible edit was made.
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TAGS = new Set([
  'iframe', 'noembed', 'noframes', 'noscript', 'plaintext', 'script',
  'style', 'textarea', 'title', 'xmp',
]);

const UNSUPPORTED_TEXT_ANCESTORS = new Set([
  'head', 'math', 'option', 'optgroup', 'pre', 'select', 'svg', 'template',
  ...RAW_TAGS,
]);

const LAYOUT_CHILDREN = new Map([
  ['html', new Set(['head', 'body'])],
  ['head', new Set(['base', 'link', 'meta', 'noscript', 'script', 'style', 'template', 'title'])],
  ['table', new Set(['caption', 'colgroup', 'tbody', 'tfoot', 'thead', 'tr'])],
  ['colgroup', new Set(['col'])],
  ['thead', new Set(['tr'])],
  ['tbody', new Set(['tr'])],
  ['tfoot', new Set(['tr'])],
  ['tr', new Set(['td', 'th'])],
]);

const TABLE_STRUCTURE = new Set(['table', 'colgroup', 'thead', 'tbody', 'tfoot', 'tr']);
const ONLY_HTML_SPACE = /^[\t\n\f\r ]+$/;
const ONLY_SPACERS = /^(?:[\t\n\f\r \u00a0]|&nbsp;|&#0*160;|&#x0*a0;)+$/i;

function markupEnd(source, start) {
  let quote = null;
  for (let pos = start; pos < source.length; pos++) {
    const character = source[pos];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      return pos + 1;
    }
  }
  return -1;
}

function readMarkup(source, start) {
  if (source.startsWith('<!--', start)) {
    const abrupt = source.startsWith('<!-->', start) ? start + 5
      : source.startsWith('<!--->', start) ? start + 6 : -1;
    const standardCommentEnd = /--!?>/g;
    standardCommentEnd.lastIndex = start + 4;
    const match = abrupt < 0 ? standardCommentEnd.exec(source) : null;
    const end = abrupt >= 0 ? abrupt : match ? match.index + match[0].length : source.length;
    return { kind: 'comment', end, closed: abrupt >= 0 || Boolean(match) };
  }
  if (source.startsWith('<![CDATA[', start)) {
    const end = source.indexOf(']]>', start + 9);
    return { kind: 'opaque', end: end < 0 ? source.length : end + 3 };
  }
  // Includes DOCTYPE, processing instructions and Outlook's unwrapped
  // downlevel-revealed conditional delimiters. Never rewrite their payload.
  if (source.startsWith('<!', start) || source.startsWith('<?', start)) {
    const end = markupEnd(source, start + 2);
    return { kind: 'opaque', end: end < 0 ? source.length : end };
  }
  const tagName = /^<(\/?)([a-z][^\t\n\f\r />=]*)/i.exec(source.slice(start, start + 256));
  if (!tagName) return null;
  const end = markupEnd(source, start + tagName[0].length);
  if (end < 0) return { kind: 'opaque', end: source.length };
  const name = tagName[2].toLowerCase();
  return {
    kind: tagName[1] ? 'close' : 'open',
    name,
    end,
    selfClosing: source[end - 2] === '/',
  };
}

function tokenize(source) {
  const tokens = [];
  const put = (token, start) => {
    tokens.push({ ...token, start, raw: source.slice(start, token.end) });
  };
  let rawTag = null;
  let pos = 0;
  while (pos < source.length) {
    if (rawTag) {
      const endTag = new RegExp(`</${rawTag}(?=[\\t\\n\\f\\r />])`, 'gi');
      endTag.lastIndex = pos;
      const match = rawTag === 'plaintext' ? null : endTag.exec(source);
      const end = match ? match.index : source.length;
      if (end > pos) put({ kind: 'opaque', end }, pos);
      pos = end;
      rawTag = null;
      continue;
    }

    const raw = source[pos] === '<' ? readMarkup(source, pos) : null;
    if (raw) {
      put(raw, pos);
      if (raw.kind === 'open' && RAW_TAGS.has(raw.name)) rawTag = raw.name;
      pos = raw.end;
      continue;
    }

    const start = pos++;
    while (pos < source.length &&
      (source[pos] !== '<' || !readMarkup(source, pos))) pos++;
    put({ kind: 'text', end: pos }, start);
  }
  return tokens;
}

function updateOpenTags(stack, token) {
  if (token.kind === 'open' && !VOID_TAGS.has(token.name)) {
    const foreign = stack.includes('svg') || stack.includes('math') ||
      token.name === 'svg' || token.name === 'math';
    if (!token.selfClosing || !foreign) stack.push(token.name);
  } else if (token.kind === 'close') {
    const matched = stack.lastIndexOf(token.name);
    if (matched >= 0) stack.length = matched;
  }
}

export function formatNewsletterHtml(source) {
  const tokens = tokenize(source);
  const stack = [];
  return tokens.map((token, index) => {
    const parent = stack[stack.length - 1];
    const children = LAYOUT_CHILDREN.get(parent);
    if (token.kind === 'text' && children && ONLY_HTML_SPACE.test(token.raw) &&
        /[\r\n]/.test(token.raw) && !stack.some((tag) => UNSUPPORTED_TEXT_ANCESTORS.has(tag) && tag !== 'head')) {
      const previous = tokens[index - 1];
      const next = tokens[index + 1];
      const validPrevious = (previous?.kind === 'open' && previous.name === parent) ||
        (previous?.kind === 'close' && children.has(previous.name)) ||
        (previous?.kind === 'open' && VOID_TAGS.has(previous.name) && children.has(previous.name));
      const closesParent = next?.kind === 'close' && next.name === parent;
      const validNext = closesParent || (next?.kind === 'open' && children.has(next.name));
      if (validPrevious && validNext) {
        // Do not introduce line breaks or touch visible runs. Reindent only an
        // existing structural line; retain its original line-ending convention.
        const indentation = '  '.repeat(Math.min(100, stack.length - (closesParent ? 1 : 0)));
        return token.raw.replace(/[ \t]*$/, indentation);
      }
    }
    updateOpenTags(stack, token);
    return token.raw;
  }).join('');
}

export function cleanNewsletterHtml(source, options = {}) {
  let result = source;
  if (options.clearComments) {
    result = tokenize(source).filter((token) =>
      token.kind !== 'comment' || !token.closed ||
      /^<!--\s*(?:\[\s*(?:if|endif)\b|<!\s*\[\s*endif\b)/i.test(token.raw),
    ).map((token) => token.raw).join('');
  }
  return options.organizeTreeView ? formatNewsletterHtml(result) : result;
}

// Each range has two pairs of offsets. tokenStart/tokenEnd delimit the entire
// contiguous text run for inert preview markers; start/end delimit only the
// editable copy, so a replacement does not consume outer source whitespace.
export function mapNewsletterText(source) {
  const stack = [];
  const ranges = [];
  for (const token of tokenize(source)) {
    const parent = stack[stack.length - 1];
    if (token.kind === 'text' && token.raw && !ONLY_SPACERS.test(token.raw) &&
        !TABLE_STRUCTURE.has(parent) &&
        !stack.some((tag) => UNSUPPORTED_TEXT_ANCESTORS.has(tag))) {
      const leading = /^[\t\n\f\r ]*/.exec(token.raw)[0].length;
      const trailing = /[\t\n\f\r ]*$/.exec(token.raw)[0].length;
      const start = token.start + leading;
      const end = token.end - trailing;
      if (end > start) {
        ranges.push({ start, end, raw: source.slice(start, end), tokenStart: token.start, tokenEnd: token.end });
      }
    }
    updateOpenTags(stack, token);
  }
  return ranges;
}

export function replaceNewsletterText(source, range, text) {
  if (!range || typeof text !== 'string') return source;
  const current = mapNewsletterText(source).find((candidate) =>
    candidate.start === range.start && candidate.end === range.end && candidate.raw === range.raw,
  );
  if (!current) return source;
  const escaped = text.replace(/\u0000/g, '\uFFFD').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return source.slice(0, current.start) + escaped + source.slice(current.end);
}

const PREVIEW_ELEMENTS = new Set((
  'a abbr b blockquote body br caption center cite code col colgroup dd div dl dt em font h1 h2 h3 h4 h5 h6 hr i img li ol p s small span strong sub sup table tbody td tfoot th thead tr u ul'
).split(' '));

export function mapNewsletterElements(source) {
  const elements = [];
  const stack = [];
  for (const token of tokenize(source)) {
    if (token.kind === 'open' && PREVIEW_ELEMENTS.has(token.name)
      && !stack.some((tag) => UNSUPPORTED_TEXT_ANCESTORS.has(tag))) {
      const insertAt = token.start + /^<[a-z][^\t\n\f\r />=]*/i.exec(token.raw)[0].length;
      elements.push({ ...token, insertAt });
    }
    updateOpenTags(stack, token);
  }
  return elements;
}

export function previewPolicyInsertion(source) {
  const tokens = tokenize(source);
  const beginning = (token) => (token.kind === 'text' && !token.raw.trim()) ||
    token.kind === 'comment' || (token.kind === 'opaque' && /^<!doctype\b/i.test(token.raw));
  let index = 0;
  while (tokens[index] && beginning(tokens[index])) index++;
  const first = tokens[index];
  if (first?.kind === 'open' && first.name === 'html') {
    index++;
    while (tokens[index] && beginning(tokens[index])) index++;
  }
  const head = tokens[index];
  if (head?.kind === 'open' && head.name === 'head') return head.end;
  return head?.start ?? source.length;
}

export function escapeNewsletterText(text) {
  return text.replace(/\u0000/g, '\uFFFD').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const EDITABLE_ATTRIBUTES = new Set(['style', 'href', 'src', 'alt', 'width', 'height']);

export function updateNewsletterAttribute(source, element, name, value) {
  if (!element || !EDITABLE_ATTRIBUTES.has(name) || (typeof value !== 'string' && value !== null)
      || source.slice(element.start, element.end) !== element.raw) return source;
  const attributes = /[^\t\n\f\r "'<>/=]+(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r >]+))?/g;
  const attributeText = source.slice(element.insertAt, element.end - 1);
  let replacement = value === null ? '' : `${name}="${escapeNewsletterText(value).replaceAll('"', '&quot;')}"`;
  for (const match of attributeText.matchAll(attributes)) {
    const literal = match[0];
    const attrName = /^[^\s'<>/=]+/.exec(literal)?.[0];
    if (attrName?.toLowerCase() !== name) continue;
    const prefix = /^[^\s'<>/=]+[\t\n\f\r ]*=[\t\n\f\r ]*/.exec(literal)?.[0];
    if (prefix && value !== null) {
      const quote = literal[prefix.length] === "'" ? "'" : '"';
      const escaped = escapeNewsletterText(value).replaceAll(quote, quote === '"' ? '&quot;' : '&#39;');
      replacement = `${prefix}${quote}${escaped}${quote}`;
    }
    const offset = element.insertAt + match.index;
    return source.slice(0, offset) + replacement + source.slice(offset + literal.length);
  }
  return value === null ? source : source.slice(0, element.insertAt) + ' ' + replacement + source.slice(element.insertAt);
}

// Insert only inside a verified authored container or after a verified img.
// Find closing tags in the source tokenizer, not in repaired preview HTML.
export function newsletterImageInsertionPoint(source, element) {
  if (!element) {
    const tokens = tokenize(source);
    return tokens.find((token) => token.kind === 'close' && ['body', 'html'].includes(token.name))?.start ?? source.length;
  }
  if (source.slice(element.start, element.end) !== element.raw) return -1;
  if (element.name === 'img') return element.end;
  let depth = 1;
  for (const token of tokenize(source.slice(element.end))) {
    if (token.name !== element.name) continue;
    if (token.kind === 'open') depth++;
    if (token.kind === 'close' && --depth === 0) return element.end + token.start;
  }
  return element.end;
}
