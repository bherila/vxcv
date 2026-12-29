import assert from 'node:assert/strict';
export async function checkOffline(page) {
  await page.locator('#presets button').last().waitFor();
  assert.equal(await page.locator('#presets button').count(), 8);
  for (const name of ['Forest','Jade','Amber','Rust','Plum','Rose','Mono','Ocean']) {
    await page.getByRole('button',{name,exact:true}).click();
    assert.ok((await page.locator('#previews figcaption').allInnerTexts()).every(label=>label.startsWith(name)));
  }
  await page.selectOption('#mode','dark');
  await page.fill('#value','#ffffff');
  await page.press('#value','Enter');
  assert.equal(await page.inputValue('#picker'),'#ffffff');
  await page.selectOption('#other','title');
  assert.match(await page.innerText('#ratio'),/1.00:1 .*Below/);
  await page.click('#reset');
  assert.notEqual(await page.inputValue('#picker'),'#ffffff');
  const red = await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='red';
    ctx.fillRect(0,0,300,150);
    return canvas.toDataURL().split(',')[1];
  });
  await page.click('#extract summary');
  await page.setInputFiles('#photo',{name:'red.png',mimeType:'image/png',buffer:Buffer.from(red,'base64')});
  await page.locator('#pixel').getByText(/#ff0000/i).waitFor();
  await page.locator('#pixels').press('Enter');
  assert.equal(await page.inputValue('#picker'),'#ff0000');
  await page.click('#clear');
  assert.ok(await page.isHidden('#pixels'));
}
export async function check(page,requests) {
  const quiet=requests.length;
  await checkOffline(page);
  assert.deepEqual(requests.slice(quiet),[]);
}
