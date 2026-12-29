import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import write from 'write-excel-file/universal-single-thread';
import read from 'read-excel-file/universal-single-thread';

const file = (name, data) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
async function save(page, format) {
  await page.selectOption('#format', format);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  return readFileSync(await download.path());
}

export async function checkOffline(page) {
  const bytes = await write([
    { sheet: 'West', data: [['Name', 'Count'], ['Ada', 16], ['Jan', 2]] },
    { sheet: 'East', data: [['Count', 'Name'], [16, 'Ada'], [3, 'Lee']] },
  ]).toArrayBuffer();
  await page.setInputFiles('#files', file('contacts.xlsx', bytes));
  await page.getByText('2 of 2 rows').waitFor();
  await page.getByLabel('contacts.xlsx · East').check();
  await page.getByText('4 of 4 rows').waitFor();
  await page.check('#unique');
  await page.locator('#heading button', { hasText: 'Count' }).click();
  await page.waitForFunction(() => document.querySelector('#rows td')?.textContent === 'Jan');
  const result = await read(await save(page, 'xlsx'));
  assert.deepEqual(result[0].data, [['Name', 'Count'], ['Jan', '2'], ['Lee', '3'], ['Ada', '16']]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('#clear');
  assert.equal(await page.locator('#rows tr').count(), 0);
}

export async function check(page) {
  await checkOffline(page);
  await page.setInputFiles('#files', file('bad.xlsx', 'broken'));
  await page.getByText('Could not open these files.', { exact: false }).waitFor();
  const rows = Array.from({ length: 60 }, (_, i) => 'A' + i + ',London');
  await page.setInputFiles('#files', file('contacts.csv', ['id,city', ...rows, 'B,Oslo'].join('\n')));
  await page.getByText('61 of 61 rows').waitFor();
  await page.click('#next');
  await page.getByText('51–61').waitFor();
  await page.selectOption('#column', 'city');
  await page.fill('#filter-rows', 'london');
  await page.getByText('60 of 61 rows').waitFor();
  const records = JSON.parse(await save(page, 'json'));
  assert.equal(records.length, 60);
  assert.deepEqual(records[59], { id: 'A59', city: 'London' });
  assert.equal((await save(page, 'csv')).toString().split('\r\n').length, 61);
}
