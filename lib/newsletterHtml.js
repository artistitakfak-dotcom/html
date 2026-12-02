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
