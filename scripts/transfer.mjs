import assert from 'node:assert/strict';

async function open(page, name, after) {
  const menu = after ? page.locator(after + ' + .open-in') : page.locator('.open-in');
  await menu.locator('button').first().click();
  const [tab] = await Promise.all([page.waitForEvent('popup'), menu.locator('span button strong', { hasText: name }).click()]);
  tab.setDefaultTimeout(10000);
  await tab.getByText('Received from').waitFor();
  assert.equal(new URL(tab.url()).hash, '');
  assert.equal(await tab.evaluate(() => window.opener), null);
  return tab;
}

// CSV → JSON → TOON → Tokens, then the refusals and a file.
export async function checkTransfer(page, site) {
  console.log('Checking transfers');
  await page.goto(site + '/csv');
  await page.click('.open-in > button');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.open-in span button', { hasText: 'Tokens' }).click();
  await page.getByText('There is nothing to open yet.').waitFor();
  await page.click('.open-in > button');
  await page.locator('.open-in > button').focus();
  await page.keyboard.press('ArrowDown');
  assert.ok(await page.locator('.open-in span button').first().evaluate(item => item === document.activeElement));
  await page.keyboard.press('End');
  assert.ok(await page.locator('.open-in span button').last().evaluate(item => item === document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.open-in span button').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Open in…');

  await page.fill('#source', 'name,secret\nAda,ünï-42');
  await page.click('#toJson');
  const json = await open(page, 'TOON');
  await page.getByText('Opened in TOON ↔ JSON.').waitFor();
  assert.match(await json.innerText('.arrival'), /^Received from CSV ↔ JSON\./);
  assert.match(await json.inputValue('#toon'), /ünï-42/);
  const tokens = await open(json, 'Tokens', '#copy-toon');
  assert.equal(await tokens.inputValue('#source'), await json.inputValue('#toon'));
  await tokens.waitForFunction(() => Number(document.querySelector('#count').textContent) > 5);
  // Only the names of recently opened tools are ever stored.
  const stored = await tokens.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]));
  assert.doesNotMatch(stored, /ünï|Ada|secret/);

  // A tab without a sender says so, and ignores data from its own window.
  const alone = await page.context().newPage();
  await alone.goto(site + '/tokens#receive');
  await alone.getByText('Nothing arrived.').waitFor();
  await alone.evaluate(() => window.postMessage({ type: 'vxcv-transfer', from: 'csv', payload: { text: 'forged' } }, '*'));
  await alone.waitForTimeout(100);
  assert.equal(await alone.inputValue('#source'), '');

  // Files keep their names and types. A second hand-off is ignored.
  const [pdf] = await Promise.all([alone.waitForEvent('popup'), alone.evaluate(() => {
    const tab = window.open('/pdf#receive');
    window.addEventListener('message', event => {
      if (event.source !== tab || event.data?.type !== 'vxcv-ready') return;
      for (const name of ['first.pdf', 'second.pdf']) {
        tab.postMessage({ type: 'vxcv-transfer', from: 'json', payload: { files: [new File(['not a pdf'], name)] } }, location.origin);
      }
    });
  })]);
  await pdf.getByText('first.pdf').first().waitFor();
  assert.equal(await pdf.getByText('second.pdf').count(), 0);
  for (const tab of [pdf, alone, tokens, json]) await tab.close();

  // Slow results open the tab first and follow when they are ready.
  await page.goto(site + '/regex');
  await page.locator('#pattern .cm-content').fill('\\d+');
  await page.locator('#text .cm-content').fill('a1 b22');
  await page.waitForFunction(() => document.querySelector('#summary').textContent === '2 matches');
  await page.waitForSelector('#download:enabled');
  const csv = await open(page, 'CSV');
  assert.equal(await csv.inputValue('#source'), '"match"\n"1"\n"22"\n');
  await csv.close();
}
