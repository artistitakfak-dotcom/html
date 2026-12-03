import { previewPolicyInsertion } from './newsletterHtml.js';

// Use the browser's real document print pipeline, not a canvas screenshot.
// The iframe is disposable: neither preview nor source is rewritten.
const PRINT_TIMEOUT = 12000;
const PRINT_FRAME_LIFETIME = 10 * 60 * 1000;
const PRINT_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline' https: data:",
  'img-src https: data:',
  'font-src https: data:',
  "object-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

function documentForPrint(source) {
  // Put the protections ahead of imported resources without discarding the
  // original doctype or relying on a potentially network-active DOMParser.
  const position = previewPolicyInsertion(source);
  const protections = `<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}"><meta name="referrer" content="no-referrer">`;
  return source.slice(0, position) + protections + source.slice(position);
}

function visibleElement(win, element) {
  const { visibility } = win.getComputedStyle(element);
  return visibility !== 'hidden' && visibility !== 'collapse' && element.getClientRects().length > 0;
}

function screenMatches(win, media) {
  const query = media?.mediaText?.trim();
  return !query || win.matchMedia(query).matches;
}

// Evaluate accessible media queries at the newsletter's real desktop
// viewport while it is still in screen mode, then keep those results in
// print. Mutate the same CSSOM (not inline copies) so relative URLs retain
// their original stylesheet base. Cross-origin sheets may be inaccessible.
function freezeScreenMedia(doc, win) {
  const seen = new Set();

  function freezeMedia(media) {
    if (media?.mediaText) media.mediaText = screenMatches(win, media) ? 'all' : 'not all';
  }

  function freezeRules(container) {
    let rules;
    try {
      rules = container.cssRules;
      if (!rules) return;
    } catch { return; }

    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      try {
        if (rule.type === win.CSSRule.PAGE_RULE) {
          container.deleteRule(i);
          continue;
        }
        if (rule.media) freezeMedia(rule.media); // e.g. @media and @import
        if (rule.type === win.CSSRule.IMPORT_RULE) {
          freezeSheet(rule.styleSheet);
        } else if (rule.cssRules) {
          freezeRules(rule);
        }
      } catch {
        // A stylesheet can be loaded but not exposed through the CSSOM.
      }
    }
  }

  function freezeSheet(sheet) {
    if (!sheet || seen.has(sheet)) return;
    seen.add(sheet);
    try {
      const owner = sheet.ownerNode;
      if (owner?.hasAttribute?.('media')) {
        owner.setAttribute('media', screenMatches(win, sheet.media) ? 'all' : 'not all');
      } else {
        freezeMedia(sheet.media);
      }
    } catch { /* Leave inaccessible sheet media alone. */ }
    freezeRules(sheet);
  }

  for (const sheet of doc.styleSheets) freezeSheet(sheet);
}

function addPageStyle(doc, width, height) {
  const style = doc.createElement('style');
  style.dataset.newsletterPrint = 'true';
  style.textContent = `
    @page { size: ${width}px ${height}px; margin: 0; }
    @media print {
      html, body, body *, body *::before, body *::after {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
    }
  `;
  doc.head.append(style);
}

function assertScreenStylesLoaded(doc, win) {
  for (const link of doc.querySelectorAll('link[rel~="stylesheet"]')) {
    if (link.relList.contains('alternate') || link.disabled ||
        (link.media && !win.matchMedia(link.media).matches)) continue;
    if (!link.sheet) {
      throw new Error('A newsletter stylesheet did not load. Check its URL or connection, then try again.');
    }
  }
}

function brokenImage(image) {
  const label = image.alt.trim().slice(0, 90);
  return new Error(label
    ? `The newsletter image “${label}” did not load. Check its URL or replace it before exporting.`
    : 'A visible newsletter image did not load. Check its URL or replace it before exporting.');
}

async function waitForImage(image) {
  try {
    if (typeof image.decode === 'function') {
      await image.decode();
    } else if (!image.complete) {
      // Only a fallback for older browsers lacking HTMLImageElement.decode.
      await new Promise((resolve, reject) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', reject, { once: true });
      });
    }
  } catch {
    throw brokenImage(image);
  }
  if (!image.complete || image.naturalWidth === 0) throw brokenImage(image);
}

function loadPrintFrame(source, width, height) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.referrerPolicy = 'no-referrer';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'fixed', left: '-10000px', top: '0',
    width: `${width}px`, height: `${height}px`, border: '0',
    pointerEvents: 'none',
  });

  const loaded = new Promise((resolve, reject) => {
    frame.addEventListener('load', resolve, { once: true });
    frame.addEventListener('error', reject, { once: true });
  });

  frame.srcdoc = documentForPrint(source);
  document.body.append(frame);
  return { frame, loaded };
}

/**
 * Open the browser's native print dialog. Choose "Save as PDF" in that dialog.
 * A resolved promise means the dialog was requested, not that a file was saved.
 */
export async function printNewsletterPdf(source, { width = 800, timeoutMs = PRINT_TIMEOUT } = {}) {
  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    throw new Error('Printing is unavailable in this browser.');
  }
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('Add newsletter HTML before exporting a PDF.');
  }
  if (!Number.isInteger(width) || width < 320 || width > 1600) {
    throw new Error('The printable width must be between 320 and 1600 pixels.');
  }

  const height = Math.round(width * Math.SQRT2);
  const previousFocus = document.activeElement;
  const { frame, loaded } = loadPrintFrame(source, width, height);
  let waitTimer;
  let removalTimer;
  const cleanup = () => {
    clearTimeout(removalTimer);
    frame.remove();
    previousFocus?.focus?.({ preventScroll: true });
  };

  try {
    const ready = (async () => {
      await loaded;
      const doc = frame.contentDocument;
      const win = frame.contentWindow;
      if (!doc?.body || !doc.head || typeof win?.print !== 'function') {
        throw new Error('The browser could not open the newsletter print view.');
      }

      assertScreenStylesLoaded(doc, win);
      freezeScreenMedia(doc, win);
      addPageStyle(doc, width, height);

      // Explicitly load offscreen images too, as later PDF pages need them.
      // Hidden alternatives (including a responsive branch) are not printed.
      const images = Array.from(doc.images).filter((image) => visibleElement(win, image));
      for (const image of images) image.loading = 'eager';
      doc.documentElement.getBoundingClientRect(); // Start layout-dependent font loads.
      await Promise.all([...images.map(waitForImage), doc.fonts?.ready]);

      return win;
    })();

    const timeout = new Promise((_, reject) => {
      waitTimer = setTimeout(
        () => reject(new Error('Newsletter images, styles or fonts did not finish loading. Check the connection and try again.')),
        timeoutMs,
      );
    });

    const win = await Promise.race([ready, timeout]);
    clearTimeout(waitTimer);
    win.addEventListener('afterprint', cleanup, { once: true });
    removalTimer = setTimeout(cleanup, PRINT_FRAME_LIFETIME);
    win.focus();
    win.print();
  } catch (error) {
    clearTimeout(waitTimer);
    cleanup();
    if (error instanceof Error && error.message) throw error;
    throw new Error('Could not open the newsletter print view.');
  }
}
