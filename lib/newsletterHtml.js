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

const EDITABLE_ATTRIBUTES = new Set([
  'style', 'href', 'src', 'alt', 'width', 'height', 'bgcolor', 'align', 'valign',
  'border', 'cellspacing', 'cellpadding', 'role', 'colspan', 'rowspan',
]);
const AUTHORED_ATTRIBUTES = /[^\t\n\f\r "'<>/=]+(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r >]+))?/g;
const TAG_NAME_PREFIX = /^<[a-z][^\t\n\f\r />=]*/i;

export function updateNewsletterAttribute(source, element, name, value) {
  if (!element || !EDITABLE_ATTRIBUTES.has(name) || (typeof value !== 'string' && value !== null)
      || source.slice(element.start, element.end) !== element.raw) return source;
  const attributeText = source.slice(element.insertAt, element.end - 1);
  let replacement = value === null ? '' : `${name}="${escapeNewsletterText(value).replaceAll('"', '&quot;')}"`;
  for (const match of attributeText.matchAll(AUTHORED_ATTRIBUTES)) {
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

// Structural edits need stricter source boundaries than preview binding does.
// Keep a record of the authored tags without depending on the browser's repairs.
function structuralSource(source) {
  const tokens = tokenize(source);
  const stack = [];
  const records = new Map();
  for (const token of tokens) {
    if (token.kind === 'open') {
      const parent = stack.at(-1) ?? null;
      const record = { token, parent, children: [], close: null, damaged: false };
      records.set(token.start, record);
      parent?.children.push(record);
      const foreign = ['svg', 'math'].includes(token.name) ||
        stack.some(({ token: ancestor }) => ['svg', 'math'].includes(ancestor.name));
      if (!VOID_TAGS.has(token.name) && !(foreign && token.selfClosing)) stack.push(record);
    } else if (token.kind === 'close') {
      const index = stack.findLastIndex(({ token: open }) => open.name === token.name);
      if (index === -1) {
        if (!VOID_TAGS.has(token.name) && stack.length) stack.at(-1).damaged = true;
      } else {
        const record = stack[index];
        record.close = token;
        record.damaged ||= stack.length !== index + 1;
        if (record.damaged && record.parent) record.parent.damaged = true;
        stack.length = index;
      }
    }
  }
  return { tokens, records, stack };
}

function authoredRecord(records, element) {
  const record = element && records.get(element.start);
  if (!record || record.token.raw !== element.raw || record.token.end !== element.end ||
      record.token.name !== element.name) return null;
  return record;
}

function explicitRange(record) {
  if (!record?.close || record.damaged || record.token.selfClosing || VOID_TAGS.has(record.token.name)) return null;
  return {
    start: record.token.start,
    end: record.close.end,
    innerStart: record.token.end,
    innerEnd: record.close.start,
  };
}

export function newsletterElementRange(source, element) {
  if (!element) return null;
  return explicitRange(authoredRecord(structuralSource(source).records, element));
}

const BLOCK_HOSTS = new Set(['body', 'td', 'th', 'div', 'center', 'blockquote', 'li', 'dd', 'section', 'article', 'main', 'aside']);
const BLOCK_PEERS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'ol', 'ul', 'dl', 'hr']);
const CONDITIONAL_MARKUP = /^<!\s*(?:--\s*(?:<!\s*)?)?\[\s*(?:if|endif)\b/i;

export function newsletterBlockInsertionPoint(source, element) {
  const { tokens, records, stack } = structuralSource(source);
  if (!element) {
    const body = [...records.values()].find(({ token }) => token.name === 'body');
    if (body) return explicitRange(body)?.innerEnd ?? -1;
    const html = [...records.values()].find(({ token }) => token.name === 'html');
    if (html) return explicitRange(html)?.innerEnd ?? -1;
    // Do not append a block into an unclosed script, cell, or comment.
    const lastToken = tokens.at(-1);
    if (stack.length || (lastToken?.kind === 'comment' && !lastToken.closed) ||
        (lastToken?.kind === 'opaque' && !lastToken.raw.endsWith('>'))) return -1;
    return source.length;
  }

  let record = authoredRecord(records, element);
  while (record) {
    const name = record.token.name;
    const range = explicitRange(record);
    if (BLOCK_HOSTS.has(name)) {
      // A block-level element can legally be wrapped in a link on the web.
      // Don't insert another link or CTA inside it in newsletter HTML.
      for (let ancestor = record.parent; ancestor; ancestor = ancestor.parent) {
        if (ancestor.token.name === 'a') return -1;
      }
      return range?.innerEnd ?? -1;
    }
    if (BLOCK_PEERS.has(name)) {
      const parent = record.parent;
      if (parent && !BLOCK_HOSTS.has(parent.token.name) && parent.token.name !== 'html') return -1;
      return name === 'hr' ? record.token.end : range?.end ?? -1;
    }
    if (TABLE_STRUCTURE.has(name) || UNSUPPORTED_TEXT_ANCESTORS.has(name)) return -1;
    if (!record.parent && VOID_TAGS.has(name)) return record.token.end;
    record = record.parent;
  }
  return -1;
}

const TABLE_SECTIONS = new Set(['thead', 'tbody', 'tfoot']);
const TABLE_CELLS = new Set(['td', 'th']);
const TABLE_OPERATIONS = new Set(['add-row', 'remove-row', 'add-column', 'remove-column']);
const SPAN_OPERATIONS = new Set(['merge-right', 'merge-down', 'split-cell']);
const CELL_PRESENTATION = new Set(['style', 'class', 'align', 'valign', 'bgcolor', 'height']);

function simpleTableRows(source, model, table) {
  const range = explicitRange(table);
  if (!range) return null;
  const contentTokens = model.tokens.filter(({ start, end }) => start >= range.innerStart && end <= range.innerEnd);
  if (contentTokens.some((token) =>
    (token.kind === 'open' && /^(?:table|col|colgroup|v:)/.test(token.name)) ||
    ((token.kind === 'comment' || token.kind === 'opaque') && CONDITIONAL_MARKUP.test(token.raw)))) return null;

  function cleanGaps(record) {
    const boundary = explicitRange(record);
    if (!boundary) return false;
    let pos = boundary.innerStart;
    for (const child of record.children) {
      if (!explicitRange(child) || /\S/.test(source.slice(pos, child.token.start).replace(/<!--[\s\S]*?-->/g, ''))) return false;
      pos = child.close.end;
    }
    return !/\S/.test(source.slice(pos, boundary.innerEnd).replace(/<!--[\s\S]*?-->/g, ''));
  }

  if (!cleanGaps(table)) return null;
  // Only explicit rows and familiar sections can be changed without repairing
  // source. A caption is retained, but custom structural elements are refused.
  const direct = table.children.filter(({ token }) => token.name !== 'caption');
  const sections = direct.every(({ token }) => TABLE_SECTIONS.has(token.name));
  if (!sections && !direct.every(({ token }) => token.name === 'tr')) return null;
  if (sections && direct.some((section) => !cleanGaps(section) || !section.children.length)) return null;
  const rows = sections ? direct.flatMap(({ children }) => children) : direct;
  if (!rows.length || rows.some((row) => row.token.name !== 'tr' || !cleanGaps(row) ||
      row.children.some(({ token }) => !TABLE_CELLS.has(token.name)))) return null;
  return rows;
}

function rectangularTable(source, model, table) {
  const rows = simpleTableRows(source, model, table);
  if (!rows) return null;
  const columns = rows[0].children.length;
  if (!columns || rows.some((row) => row.children.length !== columns || row.children.some((cell) =>
    /[\s/]\s*(?:rowspan|colspan)(?:\s|=|\/?>)/i.test(cell.token.raw)))) return null;
  return { rows, columns };
}

function sourceAttributes({ token: { raw } }) {
  const attributes = new Map();
  const tag = TAG_NAME_PREFIX.exec(raw)?.[0];
  if (!tag) return null;
  let offset = tag.length;
  const region = raw.slice(tag.length, -1);
  for (const match of region.matchAll(AUTHORED_ATTRIBUTES)) {
    const end = tag.length + match.index + match[0].length;
    if (!/^\s+$/.test(raw.slice(offset, tag.length + match.index))) return null;
    offset = end;
    const [, originalName, rawValue] = /^([^\s=]+)(?:\s*=\s*([\s\S]+))?$/.exec(match[0]) ?? [];
    const name = originalName?.toLowerCase();
    if (!name || attributes.has(name)) return null;
    const value = rawValue && /^["']/.test(rawValue) ? rawValue.slice(1, -1) : rawValue ?? '';
    attributes.set(name, { value, raw: match[0] });
  }
  return /^\s*$/.test(raw.slice(offset, -1)) ? attributes : null;
}

function spannedTable(source, model, table) {
  const rows = simpleTableRows(source, model, table);
  if (!rows?.length || rows.length > 100) return null;
  const slots = rows.map(() => []);
  const cells = new Map();
  function span(attributes, name, max) {
    if (!attributes.has(name)) return 1;
    const { value } = attributes.get(name);
    return /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : 0;
  }
  for (const [y, row] of rows.entries()) {
    let x = 0;
    for (const cell of row.children) {
      while (slots[y][x]) x++;
      const attributes = sourceAttributes(cell);
      if (!attributes) return null;
      const width = span(attributes, 'colspan', 24);
      const height = span(attributes, 'rowspan', 100);
      if (!width || !height || x + width > 24 || y + height > rows.length ||
          rows[y + height - 1].parent !== row.parent) return null;
      const item = { cell, attributes, x, y, width, height };
      for (let r = y; r < y + height; r++) {
        for (let c = x; c < x + width; c++) {
          if (slots[r][c]) return null;
          slots[r][c] = item;
        }
      }
      cells.set(cell, item);
      x += width;
    }
  }
  const columns = slots[0].length;
  if (!columns || slots.some((row) => row.length !== columns ||
      Array.from({ length: columns }, (_, index) => row[index]).some((item) => !item))) return null;
  return { rows, columns, slots, cells };
}

function withSpans(record, changes) {
  let tag = record.token.raw;
  const insertAt = TAG_NAME_PREFIX.exec(tag)[0].length;
  for (const [name, value] of Object.entries(changes)) {
    tag = updateNewsletterAttribute(tag, { start: 0, end: tag.length, raw: tag, insertAt }, name, value);
  }
  return tag;
}

function hasCellDimension(attributes, axis) {
  if (attributes.has(axis)) return true;
  const logical = axis === 'width' ? 'inline-size' : 'block-size';
  return new RegExp(`(?:^|;)\\s*(?:(?:min|max)-)?(?:${axis}|${logical})\\s*:`, 'i')
    .test(attributes.get('style')?.value ?? '');
}

function hasProtectedSource(model, { start, end }) {
  return model.tokens.some((token) => token.start >= start && token.end <= end &&
    (token.kind === 'comment' || token.kind === 'opaque'));
}

function applySourceEdits(source, edits) {
  return edits.sort((a, b) => b.start - a.start || b.end - a.end).reduce((current, { start, end, text }) =>
    current.slice(0, start) + text + current.slice(end), source);
}

function editTableSpan(source, model, table, cell, operation) {
  if (!cell) return source;
  const grid = spannedTable(source, model, table);
  const item = grid?.cells.get(cell);
  if (!item) return source;
  const { attributes, x, y, width, height } = item;
  const current = explicitRange(cell);
  const edits = [];
  const replace = ({ start, end }, text) => edits.push({ start, end, text });
  const insert = (at, text) => replace({ start: at, end: at }, text);
  const replaceTag = (changes) => replace(cell.token, withSpans(cell, changes));

  if (operation === 'split-cell') {
    if ((width === 1 && height === 1) || (width > 1 && hasCellDimension(attributes, 'width')) ||
        (height > 1 && hasCellDimension(attributes, 'height'))) return source;
    replaceTag({ colspan: null, rowspan: null });
    // Do not duplicate IDs or semantic associations. Reuse only visual attrs.
    const retained = [...attributes].filter(([name]) => CELL_PRESENTATION.has(name))
      .map(([, { raw }]) => ` ${raw}`).join('');
    const newCell = `<${cell.token.name}${retained}>New cell</${cell.token.name}>`;
    if (width > 1) insert(current.end, newCell.repeat(width - 1));
    for (let r = y + 1; r < y + height; r++) {
      const row = grid.rows[r];
      const anchor = row.children.find((candidate) => grid.cells.get(candidate).x > x);
      insert(anchor?.token.start ?? row.close.start, newCell.repeat(width));
    }
  } else {
    if (width !== 1 || height !== 1) return source;
    const horizontal = operation === 'merge-right';
    const axis = horizontal ? 'width' : 'height';
    const neighbor = horizontal ? grid.slots[y][x + 1] : grid.slots[y + 1]?.[x];
    if (!neighbor || neighbor.width !== 1 || neighbor.height !== 1 ||
        neighbor.cell.token.name !== cell.token.name || neighbor.cell.parent.parent !== cell.parent.parent ||
        hasCellDimension(attributes, axis) || hasCellDimension(neighbor.attributes, axis)) return source;
    // A donor with distinct styling, references, or behavior cannot be merged
    // without silently changing what its content inherits or losing metadata.
    for (const name of CELL_PRESENTATION) {
      if (attributes.get(name)?.value !== neighbor.attributes.get(name)?.value) return source;
    }
    for (const name of neighbor.attributes.keys()) {
      if (!CELL_PRESENTATION.has(name) && name !== 'rowspan' && name !== 'colspan') return source;
    }
    const donor = explicitRange(neighbor.cell);
    if (hasProtectedSource(model, current) || hasProtectedSource(model, donor)) return source;
    const donorHtml = source.slice(donor.innerStart, donor.innerEnd);
    const ownHtml = source.slice(current.innerStart, current.innerEnd);
    replaceTag(horizontal ? { colspan: '2' } : { rowspan: '2' });
    if (donorHtml) insert(current.innerEnd, (ownHtml.trim() && donorHtml.trim() ? ' ' : '') + donorHtml);
    replace(donor, '');
  }

  const result = applySourceEdits(source, edits);
  const nextModel = structuralSource(result);
  const nextTable = nextModel.records.get(table.token.start);
  const nextGrid = nextTable && spannedTable(result, nextModel, nextTable);
  return nextGrid?.columns === grid.columns && nextGrid?.rows.length === grid.rows.length ? result : source;
}

export function resizeNewsletterTable(source, element, operation) {
  if (!element || !(TABLE_OPERATIONS.has(operation) || SPAN_OPERATIONS.has(operation))) return source;
  const model = structuralSource(source);
  const selected = authoredRecord(model.records, element);
  if (!selected) return source;
  let row = null;
  let cell = null;
  let table = selected;
  while (table && table.token.name !== 'table') {
    if (table.token.name === 'tr') row = table;
    if (TABLE_CELLS.has(table.token.name)) cell = table;
    table = table.parent;
  }
  if (!table) return source;
  if (SPAN_OPERATIONS.has(operation)) return editTableSpan(source, model, table, cell, operation);
  const grid = rectangularTable(source, model, table);
  if (!grid) return source;
  row = grid.rows.includes(row) ? row : grid.rows.at(-1);
  const column = Math.max(0, cell ? row.children.indexOf(cell) : grid.columns - 1);
  const edits = [];
  const replace = ({ start, end }, text) => edits.push({ start, end, text });
  const insert = (at, text) => replace({ start: at, end: at }, text);
  const newCell = ({ token }) => `<${token.name}>New cell</${token.name}>`;
  if (operation === 'add-row') {
    if (grid.rows.length >= 100) return source;
    insert(row.close.end, `<tr>${row.children.map(newCell).join('')}</tr>`);
  } else if (operation === 'remove-row') {
    if (grid.rows.length <= 1 || (row.parent !== table && row.parent.children.length <= 1)) return source;
    const rowRange = explicitRange(row);
    if (hasProtectedSource(model, rowRange)) return source;
    replace(rowRange, '');
  } else if (operation === 'add-column') {
    if (grid.columns >= 24) return source;
    for (const current of grid.rows) {
      const anchor = current.children[column];
      insert(anchor.close.end, newCell(anchor));
    }
  } else {
    if (grid.columns <= 1) return source;
    for (const current of grid.rows) {
      const cellRange = explicitRange(current.children[column]);
      if (hasProtectedSource(model, cellRange)) return source;
      replace(cellRange, '');
    }
  }
  return applySourceEdits(source, edits);
}
