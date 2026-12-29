import assert from 'node:assert/strict';

const editor = (page, id) => page.locator('#' + id + ' .cm-content');
const ready = (page, id) => page.waitForSelector('#' + id + ':enabled');
const read = (page, id) => editor(page, id).evaluate(node => [...node.querySelectorAll('.cm-line')].map(line => line.textContent).join('\n'));

async function mask(page, text) {
  await editor(page, 'text').fill(text);
  await ready(page, 'copy');
  return read(page, 'masked');
}
async function restore(page, text) {
  await editor(page, 'reply').fill(text);
  await ready(page, 'copy-restored');
  return read(page, 'restored');
}

export async function check(page, requests) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const add = async phrase => {
    await page.fill('#phrase', phrase);
    await page.press('#phrase', 'Enter');
    await ready(page, 'copy');
  };
  // The site's policy must not block the editor's styles.
  assert.equal(await page.locator('#text .cm-editor').evaluate(node => getComputedStyle(node).display), 'flex');
  assert.ok(await page.isDisabled('#copy'));

  assert.equal(await mask(page, 'Dear Priya,\nPriya Raman <priya.raman@example.com> paid with 4111 1111 1111 1111.\nCall (555) 014-2290. <img src=x>'),
    'Dear Priya,\nPriya Raman <[EMAIL 1]> paid with [CARD 1].\nCall [PHONE 1]. <img src=x>');
  assert.equal(await page.innerText('#summary'), '3 items masked.');
  assert.deepEqual(await page.locator('#masked .swapped').allInnerTexts(), ['[EMAIL 1]', '[CARD 1]', '[PHONE 1]']);

  // Names are suggested and wait for approval. The keyboard focus stays in the list.
  assert.deepEqual(await page.locator('#ideas button').allInnerTexts(), ['+ Priya Raman', '+ Priya']);
  assert.equal(await page.innerText('#pending'), '2 suggested names are still visible.');
  assert.ok(await page.evaluate(() =>
    document.querySelector('#ideas').getBoundingClientRect().bottom <= document.querySelector('#copy').getBoundingClientRect().top));
  await page.locator('#ideas button').first().focus();
  await page.keyboard.press('Enter');
  await ready(page, 'copy');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '+ Priya');
  await page.keyboard.press('Enter');
  await ready(page, 'copy');
  assert.equal(await page.innerText('#pending'), '');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'copy');
  assert.match(await read(page, 'masked'), /^Dear \[NAME 2\],\n\[NAME 1\] <\[EMAIL 1\]>/);
  await add('ab $&');
  await add('priya');
  assert.equal(await page.innerText('#feedback'), '“priya” is already in the list.');
  assert.deepEqual(await page.locator('#phrases button').allInnerTexts(), ['Priya Raman ×', 'Priya ×', 'ab $& (not in this text) ×']);
  await page.click('#phrases button >> nth=2');
  await ready(page, 'copy');

  await page.click('#copy');
  await page.getByText('Copied.').waitFor();
  assert.equal(await clipboard(), 'Dear [NAME 2],\n[NAME 1] <[EMAIL 1]> paid with [CARD 1].\nCall [PHONE 1]. <img src=x>');

  // Selecting all in the result copies the labels too.
  await editor(page, 'masked').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  assert.match(await clipboard(), /^Dear \[NAME 2\],/);
  await page.keyboard.type('x');
  assert.match(await read(page, 'masked'), /^Dear \[NAME 2\],/);

  // Only the masked text is handed over.
  await page.click('#copy + .open-in > button');
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('.open-in span button', { hasText: 'Tokens' }).click()]);
  await tab.getByText('Received from Mask.').waitFor();
  assert.equal(await tab.inputValue('#source'), 'Dear [NAME 2],\n[NAME 1] <[EMAIL 1]> paid with [CARD 1].\nCall [PHONE 1]. <img src=x>');
  await tab.close();

  // The old result can no longer be copied or handed over.
  assert.ok(await page.evaluate(() => {
    document.querySelector('[data-kind=CARD]').click();
    return document.querySelector('#copy').disabled && document.querySelector('#copy + .open-in > button').disabled;
  }));
  await ready(page, 'copy');
  assert.match(await read(page, 'masked'), /4111 1111 1111 1111/);
  assert.match(await page.locator('label', { has: page.locator('[data-kind=CARD]') }).innerText(), /1 not masked$/);

  // Edits right before the switch still count, and old labels still restore.
  await editor(page, 'text').fill('Tell Priya to use [NAME 1] and mail zoe@example.com');
  await page.click('#show-restore');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const reply = "Dear **[Name 2]**,\n\\[NAME 1\\]'s refund to [CARD 1] is at [EMAIL 1], not [EMAIL 2] or [EMAIL 9]. [LABEL 1] name 2";
  await restore(page, reply);
  await page.waitForFunction(() => document.querySelector('#restore-summary').textContent === '6 labels swapped back.');
  assert.equal(await read(page, 'restored'),
    "Dear **Priya**,\nPriya Raman's refund to 4111 1111 1111 1111 is at priya.raman@example.com, not zoe@example.com or [EMAIL 9]. [NAME 1] name 2");
  assert.deepEqual(await page.locator('#restore-notes li').allInnerTexts(), [
    'Not from this session, so left as is: [EMAIL 9].',
    'Maybe labels, but without their brackets, so left as is: name 2.',
  ]);
  await page.click('#copy-restored');
  await page.getByText('Copied.').waitFor();
  assert.match(await clipboard(), /^Dear \*\*Priya\*\*,/);

  // Closing the tab asks first, but only while there are originals to lose.
  const asks = async () => {
    let asked = false;
    const answer = dialog => {
      asked = dialog.type() === 'beforeunload';
      return dialog.accept();
    };
    page.once('dialog', answer);
    await page.reload();
    page.off('dialog', answer);
    return asked;
  };
  assert.equal(await asks(), true);
  await editor(page, 'text').fill('Nothing private');
  await ready(page, 'copy');
  assert.equal(await asks(), false);

  assert.ok(await editor(page, 'text').evaluate(async node => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'ada@example.com');
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    return document.querySelector('#copy').disabled;
  }));

  // A cleared session forgets every value and label, and ignores work in progress.
  await mask(page, 'bob@example.com ada@example.com');
  await add('Ada');
  await editor(page, 'text').fill('cy@example.com '.repeat(20_000));
  await page.waitForTimeout(170);
  await page.click('#clear');
  await page.waitForTimeout(300);
  assert.equal(await page.innerText('#summary'), 'Nothing masked yet.');
  assert.equal(await page.locator('#phrases button, #masked .swapped').count(), 0);
  assert.equal(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented; }), false);
  await page.click('#show-restore');
  assert.equal(await restore(page, '[EMAIL 1]'), '[EMAIL 1]');
  assert.match(await page.innerText('#restore-summary'), /^Mask your text in this tab first\./);
  await page.click('#show-mask');
  assert.equal(await mask(page, 'dee@example.com'), '[EMAIL 1]');

  // A few megabytes: the page keeps answering, and only visible lines are drawn.
  const before = requests.length;
  await page.evaluate(() => {
    window.slowest = 0;
    let last = performance.now();
    window.ticking = setInterval(() => { window.slowest = Math.max(window.slowest, performance.now() - last); last = performance.now(); }, 10);
    const data = new DataTransfer();
    data.setData('text/plain', Array.from({ length: 30_000 }, (_, i) =>
      `Ticket ${i} from user${i}@example.com at 203.0.113.${i % 250}, call 555-014-2290 about order 48213.`).join('\n'));
    const target = document.querySelector('#text').shadowRoot.querySelector('.cm-content');
    target.focus();
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => /^90,00[12] items/.test(document.querySelector('#summary').textContent), null, { timeout: 30000 });
  const slowest = await page.evaluate(() => { clearInterval(window.ticking); return window.slowest; });
  assert.ok(slowest < 1500, 'The page froze for ' + Math.round(slowest) + ' ms');
  assert.ok(await page.locator('#masked .cm-line').count() < 200);
  await page.click('#copy');
  await page.getByText('Copied.').waitFor();
  const copied = await clipboard();
  assert.equal(copied.split('\n').length, 30_000);
  assert.doesNotMatch(copied, /example\.com|203\.0|555-/);
  assert.equal(requests.length, before);
  // Nothing private is stored.
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href])), /example|Priya/i);

  // Received text goes into the input.
  await page.click('#clear');
  await page.goto(new URL('/json', page.url()).href);
  await page.fill('#source', '{"mail":"ada@example.com"}');
  await page.click('#minify');
  await page.click('.open-in > button');
  const mine = page.locator('.open-in span button', { hasText: 'Mask' });
  const [received] = await Promise.all([page.waitForEvent('popup'), mine.click()]);
  await ready(received, 'copy');
  assert.equal(await read(received, 'masked'), '{"mail":"[EMAIL 1]"}');
  await received.close();
}

export async function checkOffline(page) {
  assert.equal(await mask(page, 'ada@example.com'), '[EMAIL 1]');
  await page.click('#show-restore');
  assert.equal(await restore(page, 'To [EMAIL 1]'), 'To ada@example.com');
  await page.click('#clear');
}
