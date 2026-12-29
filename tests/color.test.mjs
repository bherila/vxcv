import assert from 'node:assert/strict';
import test from 'node:test';
import { contrast, hsl, palette } from '../tools/color/math.ts';
import { presets } from '../tools/color/presets.ts';
test('contrast and conversion use sRGB endpoints', () => {
  assert.equal(contrast('#ffffff','#000000'),21);
  assert.equal(contrast('#aa33bb','#aa33bb'),1);
  assert.ok(contrast('#777777','#FFFFFF')<4.5);
  assert.equal(hsl('#ff0000'),'hsl(0 100% 50%)');
  assert.deepEqual(palette(new Uint8ClampedArray([255,0,0,255,0,255,0,0])),['#FF0000']);
});
test('the eight UI schemes include matching sets of light and dark roles', () => {
  assert.equal(Object.keys(presets).length,8);
  for (const {dark,light} of Object.values(presets)) {
    assert.deepEqual(Object.keys(dark),Object.keys(light));
    assert.equal(Object.keys(light).length,11);
  }
});
