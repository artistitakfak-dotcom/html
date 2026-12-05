const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:3000';
let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });
});
after(async () => { await browser?.close(); });

async function onNewsletter(run) {
  const page = await browser.newPage({ viewport: { width: 1512, height: 960 } });
  page.setDefaultTimeout(8000);
  const remote = [];
  try {
    await page.route(/https:\/\/newsletter-check\.invalid\//, (route) => {
      remote.push(route.request().url());
      return route.abort();
    });
    await page.goto(baseURL);
    await page.locator('[contenteditable="true"]').getByText('Welcome To The HTML Editor!').waitFor();
    await page.getByRole('combobox', { name: 'Editing mode' }).selectOption({ label: 'Newsletter safe' });
    const source = page.getByRole('textbox', { name: 'HTML source', exact: true });
    const controls = page.getByRole('region', { name: 'Newsletter checks' });
    await controls.waitFor();
    await run({ page, source, controls });
    assert.deepEqual(remote, [], 'checks must not probe links or load external images');
  } finally {
    await page.close();
  }
}

test('newsletter source checks show link, image and placeholder findings without rewriting HTML', { timeout: 25000 }, () => onNewsletter(async ({ source, controls }) => {
  const fixture = [
    '<!doctype html><html><head><meta charset="utf-8"></head><body>',
    '<a href="#not-present">Jump</a>',
    '<a href="https://newsletter-check.invalid/checkout">Go</a>',
    '<img src="https://newsletter-check.invalid/logo.png">',
    '<p>Hi {{ first_name }}</p></body></html>',
  ].join('\n');
  await source.fill(fixture);
  await controls.getByRole('button', { name: 'Check links & images' }).click();
  await controls.getByText('3 items to review', { exact: true }).waitFor();
  assert.equal(await controls.getByText(/points to an anchor/).count(), 1);
  assert.equal(await controls.getByText(/no alt attribute/).count(), 1);
  assert.equal(await controls.getByText(/Review this placeholder/).count(), 1);
  assert.equal(await controls.getByText(/Live availability was not checked. External links: 1. Hosted images: 1./).count(), 1);
  assert.equal(await source.inputValue(), fixture);
  await source.fill('<p>Updated copy</p>');
  await controls.getByText('Run the check again after changing the newsletter.').waitFor();
}));

test('newsletter responsive check measures mobile overflow and CSS fix at the same widths', { timeout: 25000 }, () => onNewsletter(async ({ source, controls }) => {
  const fixture = '<!doctype html><html><head><style>body{margin:0}.box{width:640px;height:100px}</style></head><body><div class="box"><img src="https://newsletter-check.invalid/logo.png" alt=""></div></body></html>';
  const check = controls.getByRole('button', { name: 'Check responsive layout' });
  await source.fill(fixture);
  await check.click();
  await controls.getByText(/Mobile \(375px\): content extends about 265px/).waitFor();
  assert.equal(await controls.getByText(/Desktop \(800px\): content extends/).count(), 0);
  assert.equal(await source.inputValue(), fixture);

  const fixed = fixture.replace('</style>', '@media(max-width:480px){.box{width:100%}}</style>');
  await source.fill(fixed);
  await check.click();
  await controls.getByText('No horizontal overflow at 375px or 800px.', { exact: true }).waitFor();
  assert.equal(await source.inputValue(), fixed);
}));
