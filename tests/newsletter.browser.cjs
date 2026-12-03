const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const { before, after, test } = require('node:test');

const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const fixturePath = join(__dirname, 'fixtures', 'newsletter-bilingual.html');

let browser;
let fixture;
before(async () => {
  fixture = await readFile(fixturePath, 'utf8');
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });
});
after(async () => {
  await browser?.close();
});

async function withPage(run) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 960 }, acceptDownloads: true });
  page.setDefaultTimeout(8000);
  try {
    await page.goto(baseURL);
    const mode = page.getByRole('combobox', { name: 'Editing mode', exact: true });
    const source = page.getByRole('textbox', { name: 'HTML source', exact: true });
    await source.waitFor();
    // The generic preview is populated in a client effect, so this also
    // waits for React hydration before a rapid source/mode change.
    await page.locator('[contenteditable="true"]').getByText('Welcome To The HTML Editor!').waitFor();
    await run({ page, mode, source });
  } finally {
    await page.close();
  }
}

async function eventually(assertion, timeout = 4000) {
  const expires = Date.now() + timeout;
  for (;;) {
    try { return await assertion(); }
    catch (error) {
      if (Date.now() >= expires) throw error;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
}

test('newsletter desktop/mobile previews honor media queries; format, visual editing and both downloads preserve source', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Format newsletter', exact: true }).waitFor();
  await source.fill(fixture);

  const preview = page.frameLocator('iframe[title="Newsletter preview"]');
  const heading = preview.locator('#title-sq');
  await heading.waitFor();
  const viewport = () => heading.evaluate(node => ({
    width: node.ownerDocument.defaultView.innerWidth,
    fontSize: node.ownerDocument.defaultView.getComputedStyle(node).fontSize,
    breakpoint: node.ownerDocument.defaultView.matchMedia('(max-width: 480px)').matches,
  }));

  await page.getByRole('button', { name: 'Desktop', exact: true }).click();
  await eventually(async () => assert.deepEqual(await viewport(), { width: 800, fontSize: '30px', breakpoint: false }));
  if (process.env.NEWSLETTER_ARTIFACTS) {
    await mkdir(process.env.NEWSLETTER_ARTIFACTS, { recursive: true });
    await page.screenshot({ path: join(process.env.NEWSLETTER_ARTIFACTS, 'newsletter-desktop-preview.png') });
  }
  await page.getByRole('button', { name: 'Mobile', exact: true }).click();
  await eventually(async () => assert.deepEqual(await viewport(), { width: 375, fontSize: '22px', breakpoint: true }));
  assert.equal(await preview.locator('#title-en').textContent(), 'Instant payments');
  assert.equal(await preview.locator('#cta-sq').textContent(), 'Mëso më shumë');

  await page.getByRole('button', { name: 'Format newsletter', exact: true }).click();
  const formatted = await source.inputValue();
  assert.ok(formatted.includes('<!--[if mso]><v:roundrect'));
  assert.ok(formatted.includes('<!--<![endif]-->'));
  assert.ok(formatted.includes('@media only screen and (max-width: 480px)'));
  assert.ok(formatted.includes('mso-table-lspace:0pt'));
  assert.ok(formatted.includes('<!-- ordinary body comment retained by default -->'));

  await heading.click();
  assert.equal(await page.getByText('Newsletter text block', { exact: true }).count(), 0);
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Pagesa në ');
  await page.keyboard.insertText('çdo kohë');
  const edited = formatted.replace('Pagesa të menjëhershme', 'Pagesa në çdo kohë');
  assert.equal(await source.inputValue(), edited, 'visual edit changes only the exact source text');
  await eventually(async () => assert.equal(await heading.textContent(), 'Pagesa në çdo kohë'));

  for (const format of ['HTML', 'TXT']) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download ' + format, exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), new RegExp('\\.' + format.toLowerCase() + '$'));
    assert.deepEqual(await readFile(await download.path()), Buffer.from(edited, 'utf8'));
    await download.delete();
  }

  if (process.env.NEWSLETTER_ARTIFACTS) {
    await mkdir(process.env.NEWSLETTER_ARTIFACTS, { recursive: true });
    await page.screenshot({ path: join(process.env.NEWSLETTER_ARTIFACTS, 'newsletter-mobile-preview.png') });
  }
}));

test('newsletter preview does not execute imported scripts, and copy remains editable', { timeout: 22000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Format newsletter', exact: true }).waitFor();
  const instrumented = fixture.replace('</body>', '<script>document.body.setAttribute("data-fixture-script-ran", "yes");</script></body>');
  await source.fill(instrumented);
  const preview = page.frameLocator('iframe[title="Newsletter preview"]');
  await preview.locator('#title-sq').waitFor();
  assert.equal(await preview.locator('body').getAttribute('data-fixture-script-ran'), null);
  assert.equal(await source.inputValue(), instrumented, 'preview isolation does not rewrite export source');
}));

test('general editor remains available and generic formatting obeys its comment checkbox', { timeout: 26000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'General purpose' });
  await source.fill('<p>General editor example</p>');
  const editable = page.locator('[contenteditable="true"]').first();
  await editable.waitFor();
  assert.equal(await editable.textContent(), 'General editor example');
  await editable.fill('A general visual edit');
  assert.ok((await source.inputValue()).includes('A general visual edit'));

  await source.fill('<!-- keep me --><p>General <strong>formatting</strong></p>');
  await page.getByRole('button', { name: 'Clean', exact: true }).click();
  let dialog = page.getByRole('dialog');
  const checkboxes = dialog.getByRole('checkbox');
  for (const checkbox of await checkboxes.all()) {
    if ((await checkbox.getAttribute('id')) === 'clean-option-organizeTreeView') await checkbox.check();
    else await checkbox.uncheck();
  }
  await dialog.getByRole('button', { name: 'Clean', exact: true }).click();
  assert.ok((await source.inputValue()).includes('<!-- keep me -->'));

  await page.getByRole('button', { name: 'Clean', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Clear comments', exact: true }).check();
  await dialog.getByRole('button', { name: 'Clean', exact: true }).click();
  const cleaned = await source.inputValue();
  assert.ok(!cleaned.includes('keep me'));
  assert.ok(cleaned.includes('formatting'));
}));

test('in-frame formatting and link/image edits patch only their source element', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Element settings', exact: true }).waitFor();
  const original = fixture.replace('</body>', '<img id="demo-image" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="32" height="32" alt="Shembull"></body>');
  await source.fill(original);
  const preview = page.frameLocator('iframe[title="Newsletter preview"]');
  await preview.locator('#title-en').click();
  await page.getByRole('button', { name: 'Italic', exact: true }).click();
  await eventually(async () => assert.equal(await preview.locator('#title-en').evaluate((n) => getComputedStyle(n).fontStyle), 'italic'));
  const formatting = await source.inputValue();
  assert.ok(formatting.includes('<!--[if mso]><v:roundrect'));
  assert.ok(formatting.includes('font-style: italic;'));

  await page.getByRole('button', { name: 'Element settings', exact: true }).click();
  await preview.locator('#cta-sq').click();
  assert.ok((await preview.locator('body').textContent()).includes('Mëso më shumë'), 'selecting an anchor does not navigate away');
  const linkField = page.getByRole('textbox', { name: 'Link URL', exact: true });
  await linkField.fill('https://example.com/learn?lang=sq&type=demo');
  await linkField.press('Enter');
  await eventually(async () => assert.equal(await preview.locator('#cta-sq').getAttribute('href'), 'https://example.com/learn?lang=sq&type=demo'));
  assert.ok((await source.inputValue()).includes('https://example.com/learn?lang=sq&amp;type=demo'));
  await preview.locator('#demo-image').click();
  const altField = page.getByRole('textbox', { name: 'Alternative text', exact: true });
  await altField.fill('Pamje për shembull');
  await altField.press('Enter');
  await eventually(async () => assert.equal(await preview.locator('#demo-image').getAttribute('alt'), 'Pamje për shembull'));
}));

test('desktop and mobile match the exported HTML in both editing and clean preview', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Element settings', exact: true }).waitFor();
  const mockAssets = (route) => route.request().url().endsWith('.css')
    ? route.fulfill({ contentType: 'text/css', body: 'head#original-head ~ body #title-en { font-family: Georgia, serif; color: #233497 !important; letter-spacing: 0.4px; }' })
    : route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="42" height="18"><rect width="42" height="18" fill="#5bbaaa"/></svg>' });
  await page.route('https://newsletter-fixture.test/**', mockAssets);
  const parityFixture = fixture
    .replace('<head>', '<head id="original-head">')
    .replace('</head>', '<link href="https://newsletter-fixture.test/news.css" rel="stylesheet"></head>')
    .replace('</body>', '<img id="example-pixel" src="https://newsletter-fixture.test/artwork.svg" alt=""></body>');
  await source.fill(parityFixture);
  const rendered = page.locator('iframe[title="Newsletter preview"]');
  const iframe = rendered.contentFrame();
  await iframe.locator('#title-sq').waitFor();
  assert.equal(await iframe.locator('head').getAttribute('id'), 'original-head');
  assert.equal(await iframe.locator('#example-pixel').evaluate((n) => n.naturalWidth), 0);
  await page.getByRole('checkbox', { name: 'Load external assets', exact: true }).check();
  await eventually(async () => assert.equal(await iframe.locator('#example-pixel').evaluate((n) => n.naturalWidth), 42));
  const [exported] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download HTML', exact: true }).click(),
  ]);
  const exportedText = await readFile(await exported.path(), 'utf8');
  assert.equal(exportedText, parityFixture);
  await exported.delete();
  const sample = (root) => {
    const doc = root.ownerDocument;
    const win = doc.defaultView;
    return ['body', '#title-sq', '#title-en', '#cta-sq', 'table', 'td', '#example-pixel'].map((selector) => {
      const node = doc.querySelector(selector);
      const css = win.getComputedStyle(node);
      const { x, y, width, height } = node.getBoundingClientRect();
      return [
        x, y, width, height, css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight,
        css.padding, css.margin, css.letterSpacing, css.color, css.backgroundColor,
        css.textAlign, css.borderCollapse, css.whiteSpace, css.overflowWrap, node.naturalWidth ?? null,
      ];
    });
  };
  const clean = await browser.newPage();
  await clean.route('https://newsletter-fixture.test/**', mockAssets);
  try {
    for (const [label, expectedWidth] of [['Desktop', 800], ['Mobile', 375]]) {
      await page.getByRole('button', { name: label, exact: true }).click();
      const bounds = await rendered.boundingBox();
      await clean.setViewportSize({ width: expectedWidth, height: Math.round(bounds.height) });
      await clean.setContent(exportedText, { waitUntil: 'load' });
      await Promise.all([page.bringToFront(), clean.evaluate(() => document.fonts.ready)]);
      const expected = await clean.locator('body').evaluate(sample);
      assert.match(expected[2][4], /Georgia/);
      assert.equal(expected[2][11], 'rgb(35, 52, 151)');
      const mediaWidth = await iframe.locator('body').evaluate((body) => body.ownerDocument.defaultView.innerWidth);
      assert.equal(mediaWidth, expectedWidth);
      assert.deepEqual(await iframe.locator('body').evaluate(sample), expected, label + ' edit view differs');
      await page.getByRole('button', { name: 'Edit in preview', exact: true }).click();
      await eventually(async () => assert.equal(await iframe.locator('body').evaluate((body) => body.ownerDocument.designMode), 'off'));
      assert.deepEqual(await iframe.locator('body').evaluate(sample), expected, label + ' read-only view differs');
      await page.getByRole('button', { name: 'Edit in preview', exact: true }).click();
    }
  } finally { await clean.close(); }
}));

test('added newsletter artwork fits its cell on desktop and mobile without stretching', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await page.route('https://artwork-fixture.test/**', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="800"><rect width="1600" height="800" fill="#08734c"/></svg>',
  }));
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Add image', exact: true }).waitFor();
  await source.fill(fixture);
  const preview = page.frameLocator('iframe[title="Newsletter preview"]');
  await preview.locator('#copy-sq').click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await page.getByRole('textbox', { name: 'HTTPS image URL' }).fill('https://artwork-fixture.test/hero.svg');
  await page.getByRole('textbox', { name: 'Alternative text' }).fill('Ilustrim');
  await page.getByRole('spinbutton', { name: 'Maximum width (px)' }).fill('2500');
  await page.getByRole('button', { name: 'Insert image', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Load external assets' }).check();

  const image = preview.locator('#copy-sq img[alt="Ilustrim"]');
  const box = () => image.evaluate((img) => {
    const { width, height, right } = img.getBoundingClientRect();
    const paragraph = img.closest('p').getBoundingClientRect();
    return { width, height, right, parentRight: paragraph.right, natural: img.naturalWidth };
  });
  await eventually(async () => assert.equal((await box()).natural, 1600));
  const desktop = await box();
  await page.getByRole('button', { name: 'Mobile', exact: true }).click();
  await eventually(async () => {
    const mobile = await box();
    assert.ok(desktop.width > mobile.width);
    assert.ok(mobile.right <= mobile.parentRight + 0.1);
    assert.ok(mobile.width <= 375);
    assert.ok(Math.abs(mobile.width / mobile.height - 2) < 0.01);
  });
  const result = await source.inputValue();
  const inserted = /<img src="https:\/\/artwork-fixture.test\/hero\.svg"[^>]+>/.exec(result)?.[0];
  assert.ok(inserted);
  assert.match(inserted, /width="\d+" style="display:block;width:100%;max-width:\d+px;height:auto;"/);
  assert.equal(result.replace(inserted, ''), fixture, 'adding an image did not touch tables, CSS or Outlook markup');
}));

test('fit an existing image removes fixed height and keeps the aspect ratio', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await page.route('https://artwork-fixture.test/**', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="#08734c"/></svg>',
  }));
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Add image', exact: true }).waitFor();
  await source.fill(fixture.replace('</h2>', '</h2><img id="too-big" width="1600" height="1600" src="https://artwork-fixture.test/hero.svg" style="border:1px solid #ccc;" alt="Preview image">'));
  await page.getByRole('checkbox', { name: 'Load external assets' }).check();
  const img = page.frameLocator('iframe[title="Newsletter preview"]').locator('#too-big');
  await img.click({ position: { x: 10, y: 10 } });
  await page.getByRole('button', { name: 'Fit image', exact: true }).click();
  await page.getByRole('button', { name: 'Mobile', exact: true }).click();
  await eventually(async () => {
    assert.equal(await img.getAttribute('height'), null);
    const dimensions = await img.evaluate((el) => ({ w: el.clientWidth, h: el.clientHeight }));
    assert.ok(dimensions.w > 0 && dimensions.w <= 375);
    assert.ok(Math.abs(dimensions.w / dimensions.h - 3) < 0.08);
    assert.match(await img.getAttribute('style'), /border:1px solid #ccc;/);
  });
}));

test('uploading a newsletter image puts its bytes in the HTML without loading external assets', { timeout: 35000 }, () => withPage(async ({ page, mode, source }) => {
  await mode.selectOption({ label: 'Newsletter safe' });
  await page.getByRole('button', { name: 'Add image', exact: true }).waitFor();
  await source.fill(fixture);
  const preview = page.frameLocator('iframe[title="Newsletter preview"]');
  await preview.locator('#copy-en').click();
  await page.getByRole('button', { name: 'Add image', exact: true }).click();
  await page.getByLabel('Or upload a file').setInputFiles({
    name: 'pixel.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
  });
  await page.getByRole('textbox', { name: 'Alternative text' }).fill('Embedded');
  await page.getByRole('button', { name: 'Insert image', exact: true }).click();
  const image = preview.locator('#copy-en img[alt="Embedded"]');
  await image.waitFor();
  assert.equal(await image.getAttribute('width'), '1');
  assert.match(await source.inputValue(), /src="data:image\/gif;base64,/);
  assert.equal(await page.getByRole('checkbox', { name: 'Load external assets' }).isChecked(), false);
}));

test('general-purpose image insertion also sets a responsive width', { timeout: 35000 }, () => withPage(async ({ page, source }) => {
  await page.route('https://artwork-fixture.test/**', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="800"><rect width="1600" height="800" fill="#08734c"/></svg>',
  }));
  await source.fill('<table style="width: 240px"><tr><td>Image goes here</td></tr></table>');
  await page.locator('[contenteditable=true] td').click();
  page.once('dialog', (dialog) => dialog.accept('https://artwork-fixture.test/hero.svg'));
  await page.getByRole('button', { name: 'Insert Image', exact: true }).click();
  const image = page.locator('[contenteditable=true] td img');
  await image.waitFor();
  const html = await source.inputValue();
  const width = Number(await image.getAttribute('width'));
  assert.ok(width > 0 && width <= 240);
  assert.match(html, /max-width:\s*\d+px/);
  await eventually(async () => {
    const ratio = await image.evaluate((img) => img.clientWidth / img.clientHeight);
    assert.ok(Math.abs(ratio - 2) < 0.02);
  });
}));
