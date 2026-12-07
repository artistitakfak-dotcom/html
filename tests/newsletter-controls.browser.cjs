const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {test} = require('node:test');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const url=process.env.BASE_URL || 'http://127.0.0.1:3000';
const markup='<!doctype html><html><head><meta charset="UTF-8"><style>body{margin:0}.wrap{max-width:640px;margin:0 auto}@media(max-width:480px){.wrap{width:100%}}</style></head><body><!--keep exactly--><!--[if mso]><table style="mso-table-lspace:0pt"><![endif]--><div class="wrap"><h2 id="headline">Direct edits</h2><p id="copy">Example text</p></div><!--[if mso]></table><![endif]--></body></html>';
const preserved=['<!--keep exactly-->', '<!--[if mso]><table style="mso-table-lspace:0pt"><![endif]-->', '<!--[if mso]></table><![endif]-->', '<style>body{margin:0}.wrap{max-width:640px;margin:0 auto}@media(max-width:480px){.wrap{width:100%}}</style>'];

async function eventually(fn) {
  const deadline=Date.now()+4500;
  while(true) {try{return await fn()}catch(e){if(Date.now()>deadline)throw e;await new Promise(r=>setTimeout(r,40));}}
}
async function color(page, name, value) {
  const input=page.getByLabel(name,{exact:true});
  await input.focus();
  await input.fill(value);
  await input.press('Enter');
}

test('newsletter toolbar, linked CTA and table patch source and match standalone export at both widths',{timeout:42000},async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-sandbox'], ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1500,height:960},acceptDownloads:true});
    page.setDefaultTimeout(7000);
    await page.goto(url);
    await page.locator('[contenteditable="true"]').getByText('Welcome To The HTML Editor!').waitFor();
    await page.getByRole('combobox',{name:'Editing mode'}).selectOption('newsletter');
    const source=page.getByRole('textbox',{name:'HTML source'});
    const frame=page.frameLocator('iframe[title="Newsletter preview"]');
    const title=frame.locator('#headline');
    await source.fill(markup);
    await title.click();
    await page.getByLabel('Choose font size').selectOption('24px');
    await eventually(async()=>assert.match(await source.inputValue(),/font-size: 24px/));
    await eventually(async()=>assert.equal(await title.evaluate(n=>getComputedStyle(n).fontSize),'24px'));
    await page.getByLabel('Choose font family').selectOption('Georgia, serif');
    await eventually(async()=>assert.match(await source.inputValue(),/font-family: Georgia, serif/));
    await color(page,'Text color','#123456');
    await eventually(async()=>assert.equal(await title.evaluate(n=>getComputedStyle(n).color),'rgb(18, 52, 86)'));
    await color(page,'Page background','#ddeeff');
    await eventually(async()=>assert.equal(await frame.locator('body').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(221, 238, 255)'));
    await frame.locator('#copy').click();
    await page.getByRole('button',{name:'Add button',exact:true}).click();
    const form=page.getByRole('form',{name:'Add button'});
    await form.getByLabel('Display text').fill('Learn more');
    await form.getByLabel('Destination URL').fill('https://example.com/start?a=b&c=d');
    await form.getByRole('button',{name:'Insert',exact:true}).click();
    const cta=frame.getByRole('link',{name:'Learn more'});
    await cta.waitFor();
    assert.match(await source.inputValue(),/role="presentation"/);
    assert.equal(await cta.getAttribute('href'),'https://example.com/start?a=b&c=d');
    await cta.click();
    await page.getByRole('button',{name:'Edit button or link',exact:true}).click();
    const ctaEditor=page.getByRole('form',{name:'Edit button or link'});
    await ctaEditor.getByLabel('Destination URL').fill('https://example.com/new');
    await ctaEditor.getByRole('button',{name:'Apply changes'}).click();
    await eventually(async()=>assert.equal(await cta.getAttribute('href'),'https://example.com/new'));
    await frame.locator('#copy').click();
    await page.getByRole('button',{name:'Add table',exact:true}).click();
    await page.getByRole('form',{name:'Add table'}).getByRole('button',{name:'Insert',exact:true}).click();
    await frame.getByText('Cell',{exact:true}).first().click();
    await page.getByRole('button',{name:'Add row',exact:true}).click();
    await eventually(async()=>assert.equal(await frame.getByText('New cell',{exact:true}).count(),2));
    const fromCode=(await source.inputValue()).replace('Direct edits','Kujdes në çdo hap');
    await source.fill(fromCode);
    await eventually(async()=>assert.equal(await title.textContent(),'Kujdes në çdo hap'));
    for (const required of preserved) assert.ok(fromCode.includes(required));

    const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download HTML',exact:true}).click()]);
    const output=await readFile(await download.path(),'utf8');
    assert.equal(output,fromCode);
    const standalone=await browser.newPage();
    await standalone.setContent('<iframe style="display:block;border:0;height:700px"></iframe>');
    await standalone.locator('iframe').evaluate((n, html) => {n.srcdoc=html;},output);
    const control=standalone.frameLocator('iframe');
    await control.locator('#headline').waitFor();
    const metrics=(f)=>f.locator('#headline').evaluate(n=>{
      const d=n.ownerDocument,v=d.defaultView;
      return {
        body:v.getComputedStyle(d.body).backgroundColor,
        viewport:v.innerWidth, width:n.getBoundingClientRect().width,
        scroll:d.documentElement.scrollWidth, size:v.getComputedStyle(n).fontSize,
        family:v.getComputedStyle(n).fontFamily, color:v.getComputedStyle(n).color,
        label:d.querySelector('a').textContent, link:d.querySelector('a').getAttribute('href'),
        table:[...d.querySelectorAll('table')].map(t=>t.getBoundingClientRect().width),
      };
    });
    for (const [name,width] of [['Desktop',800],['Mobile',375]]) {
      await page.getByRole('button',{name,exact:true}).click();
      await standalone.locator('iframe').evaluate((n,w)=>{n.width=w},width);
      await eventually(async()=>assert.deepEqual(await metrics(frame),await metrics(control)));
    }
  } finally {await browser.close();}
});

test('additional newsletter commands preserve surrounding markup and undo correctly',{timeout:40000},async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-sandbox'], ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1500,height:960}});
    page.setDefaultTimeout(7000);
    await page.goto(url);
    await page.locator('[contenteditable="true"]').getByText('Welcome To The HTML Editor!').waitFor();
    await page.getByRole('combobox',{name:'Editing mode'}).selectOption('newsletter');
    const source=page.getByRole('textbox',{name:'HTML source'});
    const preview=page.frameLocator('iframe[title="Newsletter preview"]');
    const content=markup.replace('</div>','<img id="hero" width="60" height="32" alt="Sample" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><table id="simple"><tbody><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></tbody></table></div>');
    await source.fill(content);
    const btn=(name)=>page.getByRole('button',{name,exact:true});
    const form=(name)=>page.getByRole('form',{name});
    const cover=preview.locator('#hero');
    await cover.click();
    await btn('Link image').click();
    await form('Image link').getByLabel('Destination URL').fill('https://example.com/image');
    await form('Image link').getByRole('button',{name:'Insert',exact:true}).click();
    await eventually(async()=>assert.equal(await preview.locator('a:has(#hero)').getAttribute('href'),'https://example.com/image'));
    await cover.click();
    await btn('Edit button or link').click();
    await form('Image link').getByLabel('Destination URL').fill('https://example.com/updated-image');
    await form('Image link').getByRole('button',{name:'Apply changes'}).click();
    await eventually(async()=>assert.equal(await preview.locator('a:has(#hero)').getAttribute('href'),'https://example.com/updated-image'));
    await cover.click();
    await btn('Remove link').click();
    await eventually(async()=>assert.equal(await preview.locator('a:has(#hero)').count(),0));
    const copy=preview.locator('#copy');
    await copy.click();
    await btn('Numbered list').click();
    await form('Numbered list').getByLabel('One list item per line').fill('First\nSecond');
    await form('Numbered list').getByRole('button',{name:'Insert',exact:true}).click();
    await eventually(async()=>assert.deepEqual(await preview.locator('ol li').allTextContents(),['First','Second']));
    await copy.click();
    await btn('Add heading').click();
    await form('Add heading').getByLabel('Text',{exact:true}).fill('Another heading');
    await form('Add heading').getByRole('button',{name:'Insert',exact:true}).click();
    await preview.getByRole('heading',{name:'Another heading'}).waitFor();
    await copy.click();
    await btn('Add divider').click();
    await eventually(async()=>assert.equal(await preview.locator('td[aria-hidden="true"]').count(),1));
    await preview.getByText('A1',{exact:true}).click();
    await btn('Merge right').click();
    await eventually(async()=>assert.equal(await preview.locator('#simple td[colspan="2"]').textContent(),'A1 B1'));
    await preview.getByText('A1 B1',{exact:true}).click();
    await btn('Split cell').click();
    await eventually(async()=>assert.equal(await preview.locator('#simple td[colspan]').count(),0));
    await btn('Undo').click();
    await eventually(async()=>assert.equal(await preview.locator('#simple td[colspan="2"]').textContent(),'A1 B1'));
    for (const required of preserved) assert.ok((await source.inputValue()).includes(required));
  } finally {await browser.close();}
});
