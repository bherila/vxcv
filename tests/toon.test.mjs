import assert from 'node:assert/strict';
import test from 'node:test';
import { toonToJson, jsonToToon } from '../tools/lib/toon.ts';

test('refuses to round large IDs, overflowing exponents or high precision decimals', () => {
  for (const number of ['-9007199254740993', '1e500', '1e-500', '0.30000000000000001']) {
    assert.throws(() => jsonToToon('{"id":' + number + '}'), /safely/);
    assert.throws(() => toonToJson('items[1]{id,value}:\n  1,' + number), /safely/);
    assert.throws(() => toonToJson('items[1]:\n  - ' + number), /safely/);
  }
});
test('accepts exact numbers, quoted IDs and strings containing long numbers', () => {
  const input = '{"id":"9007199254740993","note":"order 9999999999999999","a":[1.2000,1.2e-5,0.0,-12300]}';
  assert.deepEqual(JSON.parse(toonToJson(jsonToToon(input))), JSON.parse(input));
});
