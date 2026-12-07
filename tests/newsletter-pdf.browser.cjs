const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFile, mkdir, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { before, after, test } = require('node:test');

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAFoAAAAYCAIAAAD1Wn0yAAAAWElEQVR4nO3QMRGAQBDAwAMTWMEQHjCBXWrqVfAUWQWZbO9xzQ+cz706YWZmXx3wL+1AO9AOtAPtQDvQDrQD7UA70A60A+1AO9AOtAPtQDvQDrQD7UA78AEBIgLfN5ChyQAAAABJRU5ErkJggg==';
const sampleDir = process.env.NEWSLETTER_PDF_ARTIFACTS;
let browser;
let fixture;
before(async () => {
  fixture = await readFile(join(__dirname, 'fixtures', 'newsletter-bilingual.html'), 'utf8');
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });
});
after(async () => browser?.close());

async function withNewsletter(run) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  try {
    await page.addInitScript(() => {
      // The app prepares the real sandboxed frame. Intercept only the final
      // native print prompt, which cannot be operated in headless mode.
      const windowGetter = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        configurable: true, enumerable: windowGetter.enumerable,
        get() {
          const win = windowGetter.get.call(this);
          if (!this.sandbox.contains('allow-modals') || win?.__newsletterTestIntercepted) return win;
          Object.defineProperty(win, '__newsletterTestIntercepted', { value: true });
          const frame = this;
          win.print = () => {
            const doc = win.document;
            const envelope = doc.documentElement.cloneNode(true);
            // Capture CSSOM changes (not the original style text) so the
            // standalone Headless Chromium PDF uses the actual print CSS.
            doc.querySelectorAll('style').forEach((style, index) => {
              envelope.querySelectorAll('style')[index].textContent =
                Array.from(style.sheet.cssRules, rule => rule.cssText).join('\n');
            });
            const rect = id => {
              const { x, y, width, height } = doc.getElementById(id).getBoundingClientRect();
              return { x, y, width, height };
            };
            window.newsletterPrinted = {
              markup: '<!doctype html>' + envelope.outerHTML,
              scriptRan: doc.body.hasAttribute('data-script-ran'),
              baseURI: doc.baseURI,
              sandbox: [...frame.sandbox].sort(),
              width: win.innerWidth,
              band: rect('print-band'),
              image: rect('print-asset'),
              color: win.getComputedStyle(doc.getElementById('print-band')).backgroundColor,
              assetWidth: doc.getElementById('print-asset').naturalWidth,
              networkAssetWidth: doc.getElementById('network-asset')?.naturalWidth,
            };
            win.dispatchEvent(new win.Event('afterprint'));
          };
          return win;
        },
      });
    });
    await page.goto(baseURL);
    await page.locator('[contenteditable="true"]').getByText('Welcome To The HTML Editor!').waitFor();
    await page.getByRole('combobox', { name: 'Editing mode', exact: true }).selectOption({ label: 'Newsletter safe' });
    await page.getByRole('button', { name: 'Format newsletter', exact: true }).waitFor();
    await run({ page, source: page.getByRole('textbox', { name: 'HTML source', exact: true }) });
  } finally {
    await context.close();
  }
}

function ppm(buffer) {
  const head = /^P6\n(\d+) (\d+)\n255\n/.exec(buffer.subarray(0, 100).toString('ascii'));
  assert.ok(head, 'Poppler emitted an RGB PPM');
  const width = Number(head[1]), height = Number(head[2]);
  return {
    width, height,
    pixel(x, y) {
      const offset = head[0].length + 3 * (Math.round(y) * width + Math.round(x));
      assert.ok(offset + 2 < buffer.length);
      return [...buffer.subarray(offset, offset + 3)];
    },
  };
}

function assertColor(actual, expected) {
  assert.ok(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 4),
    `expected RGB ${expected.join(',')}; received ${actual.join(',')}`);
}

test('Export PDF keeps selectable Albanian/English text, embedded images, screen layout, and colors', { timeout: 35000 }, () => withNewsletter(async ({ page, source }) => {
  const temp = await mkdtemp(join(tmpdir(), 'newsletter-pdf-check-'));
  const output = sampleDir || temp;
  await mkdir(output, { recursive: true });
  const imageURL = 'https://newsletter-pdf-test.invalid/verified.png';
  let remoteRequest = false;
  await page.context().route(imageURL, async route => {
    remoteRequest = true;
    await route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') });
  });

  try {
    const input = fixture.replace('<head>', '<head id="original-head">')
      .replace('</head>', `<base href="https://do-not-change-base.invalid/">
<style media="screen">
@media (min-width:701px) { #print-band { background:#22785b; } }
@media print { #print-band { background:#aa0000 !important; height:12px !important; } #title-sq { display:none !important; } }
@page :first { margin:80px; size:A4; }
</style></head>`)
      .replace('</body>', `<div id="print-band" style="width:280px;height:60px;margin:36px 0 0 115px;padding:8px 10px;">
<img id="print-asset" loading="lazy" src="data:image/png;base64,${png}" width="90" height="24" alt="Shembull">
<img id="network-asset" src="${imageURL}" width="90" height="24" alt="Network asset">
</div>
<img src="data:image/png;base64,NotAValidImage" style="display:none" alt="Hidden alternate">
<script>document.body.setAttribute('data-script-ran','yes')</script></body>`);
    await source.fill(input);
    // PDF export deliberately uses 800px, even after switching the app's
    // interactive preview to Mobile.
    await page.getByRole('button', { name: 'Mobile', exact: true }).click();
    await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
    await page.waitForFunction(() => window.newsletterPrinted);

    const print = await page.evaluate(() => window.newsletterPrinted);
    assert.deepEqual(print.sandbox, ['allow-modals', 'allow-same-origin']);
    assert.ok(!print.scriptRan);
    assert.ok(!print.baseURI.includes('do-not-change-base.invalid'));
    assert.equal(print.width, 800);
    assert.equal(print.assetWidth, 90);
    assert.equal(print.networkAssetWidth, 90);
    assert.ok(remoteRequest);
    assert.equal(print.color, 'rgb(34, 120, 91)');
    assert.ok(print.markup.includes('id="original-head"'));
    assert.equal(await source.inputValue(), input, 'export does not modify source HTML');
    await page.getByText('Choose Save as PDF in the print dialog.', { exact: false }).waitFor();
    assert.equal(await page.locator('iframe[sandbox~="allow-modals"]').count(), 0, 'afterprint cleans up the print frame');

    const document = await page.context().newPage();
    await document.setViewportSize({ width: 800, height: Math.round(800 * Math.SQRT2) });
    await document.setContent(print.markup, { waitUntil: 'load' });
    await document.emulateMedia({ media: 'print' });
    const destination = join(output, 'newsletter-browser-print.pdf');
    await document.pdf({
      path: destination, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false,
    });
    await document.close();
    const text = execFileSync('pdftotext', ['-layout', destination, '-'], { encoding: 'utf8' });
    assert.match(text, /Pagesa të menjëhershme/);
    assert.match(text, /Instant payments/);
    assert.match(text, /Mëso më shumë/);
    assert.doesNotMatch(text, /HTML Editor|Editing mode|Newsletter preview/);

    const rendered = join(temp, 'render');
    execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-r', '96', destination, rendered]);
    const image = ppm(await readFile(rendered + '.ppm'));
    assert.ok(Math.abs(image.width - 800) <= 1, `printable width is ${image.width}px`);
    assertColor(image.pixel(print.band.x + 250, print.band.y + 35), [34, 120, 91]);
    assertColor(image.pixel(print.image.x + 12, print.image.y + 12), [246, 23, 101]);
    assertColor(image.pixel(print.image.x + 76, print.image.y + 12), [46, 164, 221]);
    if (sampleDir) {
      execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', '-r', '96', '-png', destination,
        join(sampleDir, 'newsletter-browser-print')]);
    }
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}));

test('Export PDF surfaces a broken visible image and does not print silently', { timeout: 24000 }, () => withNewsletter(async ({ page, source }) => {
  const input = fixture.replace('</body>',
    '<img src="data:image/png;base64,NotAValidImage" width="100" height="24" alt="Missing banner"></body>');
  await source.fill(input);
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  await page.getByText('The newsletter image “Missing banner” did not load.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.newsletterPrinted), undefined);
  assert.equal(await source.inputValue(), input);
  assert.equal(await page.locator('iframe[sandbox~="allow-modals"]').count(), 0, 'failed export cleans up the print frame');
}));
