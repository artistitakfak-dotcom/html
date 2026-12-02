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
  const plainCopy = page.getByRole('textbox', { name: 'Edit newsletter text', exact: true });
  await plainCopy.fill('Pagesa në çdo kohë');
  await page.getByRole('button', { name: 'Apply text edit', exact: true }).click();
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
