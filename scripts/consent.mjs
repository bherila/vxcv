import assert from 'node:assert/strict';

// Run on a fresh HTTPS browser context. A normal visit creates no analytics cookie.
export async function checkConsent(page, site) {
  const countCookies = async () => (await page.context().cookies(site)).filter(c => c.name === '__Host-vxcv-count');
  await page.goto(site + '/privacy');
  const checkbox = page.locator('#count-browsers');
  await checkbox.waitFor();
  assert.deepEqual(await countCookies(), []);
  assert.ok(!await checkbox.isChecked());
  const before = Date.now() / 1000;
  await checkbox.check();
  const [cookie] = await countCookies();
  assert.equal(cookie.secure, true);
  assert.equal(cookie.sameSite, 'Lax');
  assert.equal(cookie.path, '/');
  assert.match(cookie.value, /^[\da-f-]{36}$/);
  assert.ok(Math.abs(cookie.expires - before - 30 * 86400) < 30);
  await page.reload();
  assert.ok(await checkbox.isChecked());
  await checkbox.uncheck();
  assert.deepEqual(await countCookies(), []);

  // Restrict the override to a separate tab, keeping the rest of CI unchanged.
  for (const [name, value] of [['doNotTrack', '1'], ['globalPrivacyControl', true]]) {
    const tab = await page.context().newPage();
    await tab.addInitScript(({ name, value }) => Object.defineProperty(navigator, name, { value }), { name, value });
    await tab.goto(site + '/privacy');
    await tab.waitForSelector('#count-browsers:disabled');
    assert.deepEqual(await countCookies(), []);
    await tab.close();
  }
}
