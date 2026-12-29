import { test } from 'node:test';
import assert from 'node:assert/strict';
import { full, convex, projection, detect } from '../tools/scanner/geometry.ts';

test('perspective projection maps the four page corners and rejects crossed selections', () => {
  const points = [{ x: .15, y: .2 }, { x: .8, y: .1 }, { x: .9, y: .9 }, { x: .05, y: .8 }];
  assert.ok(convex(points));
  const p = projection(points);
  for (const [i, { x, y }] of full().entries()) {
    const z = p.g * x + p.h * y + 1;
    assert.ok(Math.abs((p.xx * x + p.xy * y + p.x0) / z - points[i].x) < 1e-9);
    assert.ok(Math.abs((p.yx * x + p.yy * y + p.y0) / z - points[i].y) < 1e-9);
  }
  assert.ok(!convex([points[0], points[2], points[1], points[3]]));
  assert.ok(!convex([points[0], points[1], points[1], points[3]]));
});

test('a dark desk suggests the paper bounds and a blank frame falls back to full size', () => {
  const image = { width: 100, height: 100, data: new Uint8ClampedArray(40000) };
  assert.equal(detect(image), null);
  for (let y = 15; y <= 85; y++) image.data.fill(240, (100 * y + 10) * 4, (100 * y + 91) * 4);
  assert.deepEqual(detect(image), [{ x: .1, y: .15 }, { x: .9, y: .15 }, { x: .9, y: .85 }, { x: .1, y: .85 }]);
  image.data.fill(255);
  assert.equal(detect(image), null);
});
