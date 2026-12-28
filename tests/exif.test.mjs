import assert from 'node:assert/strict';
import test from 'node:test';
import { readExif } from '../tools/lib/exif.ts';
import { avif, exif, jpeg, png, webp } from './pictures.mjs';

const strip = ({ raw, ...rest }) => rest;
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, value + ' is not ' + expected);
const sample = {
  main: {
    0x10e: 'Front door', 0x10f: 'Acme', 0x110: 'X100', 0x112: [3, [6]], 0x131: 'Acme 1.2',
    0x132: '2026:11:15 09:00:00', 0x13b: 'Dana Whitfield', 0x8298: '© Dana',
  },
  photo: {
    0x9003: '2026:11:14 08:12:33', 0x9011: '+01:00', 0xa430: 'Theo Marsh', 0xa431: '0423118', 0xa434: 'Acme 28 mm f/2',
  },
  gps: { 1: 'N', 2: [5, [[47, 1], [37, 1], [138, 10]]], 3: 'W', 4: [5, [[122, 1], [20, 1], [5748, 100]]] },
};
const expected = {
  latitude: 47 + 37 / 60 + 13.8 / 3600, longitude: -(122 + 20 / 60 + 57.48 / 3600),
  taken: '2026:11:14 08:12:33+01:00', modified: '2026:11:15 09:00:00', make: 'Acme', model: 'X100',
  lens: 'Acme 28 mm f/2', serial: '0423118', software: 'Acme 1.2', artist: 'Dana Whitfield', owner: 'Theo Marsh',
  copyright: '© Dana', description: 'Front door', orientation: 6,
};

test('every container and both byte orders give the same details and block', () => {
  for (const little of [true, false]) {
    const block = exif(sample, little);
    for (const [name, file] of Object.entries({
      block, jpeg: jpeg({ exif: block }), png: png({ exif: block }), webp: webp({ exif: block }),
      avif: avif({ exif: block }), late: avif({ exif: block, version: 2 }),
      inside: avif({ exif: block, version: 1, inside: true }), split: avif({ exif: block, version: 1, split: true }),
    })) {
      const found = readExif(file);
      assert.ok(found, name);
      assert.deepEqual(strip(found), expected, name);
      assert.deepEqual(found.raw, block, name);
      assert.notEqual(found.raw.buffer, file.buffer, name);
      assert.deepEqual(readExif(found.raw), found, name);
    }
  }
});

test('pictures without Exif, and anything else, give null', () => {
  for (const file of [jpeg({}), png({}), webp({}), avif({}), new Uint8Array(), new Uint8Array(3), new Uint8Array(5000),
    new TextEncoder().encode('II* not really'), jpeg({ exif: new TextEncoder().encode('nonsense') })]) {
    assert.equal(readExif(file), null);
  }
  assert.deepEqual(strip(readExif(exif({}))), {});
});

test('unusual but valid files are read', () => {
  const block = exif(sample);
  const file = jpeg({ exif: block });
  // Fill bytes before a marker, and another segment before Exif.
  const padded = new Uint8Array([...file.subarray(0, 2), 0xff, 0xff, 0xff, 0xfe, 0, 3, 65, ...file.subarray(2)]);
  assert.deepEqual(strip(readExif(padded)), expected);
  // Some WebP writers keep the prefix that only JPEG needs.
  assert.deepEqual(readExif(webp({ exif: new Uint8Array([69, 120, 105, 102, 0, 0, ...block]) })).raw, block);
  // A view into a larger buffer.
  assert.deepEqual(strip(readExif(new Uint8Array([1, 2, 3, ...file]).subarray(3))), expected);
  // Latin-1 names, a decimal degree and a clock that was never set.
  const old = readExif(exif({
    main: { 0x13b: new Uint8Array([74, 111, 115, 233, 0]), 0x112: [4, [3]] },
    photo: { 0x9003: '    :  :     :  :  ', 0x9004: '0000:00:00 00:00:00' },
    gps: { 2: [5, [[4751, 100]]], 3: 'E', 4: [5, [[1, 2], [0, 0], [0, 0]]] },
  }));
  assert.deepEqual(strip(old), { latitude: 47.51, longitude: .5, artist: 'José', orientation: 3 });
  assert.equal(readExif(exif({ photo: { 0x9004: '2026:01:02 03:04:05', 0x9012: 'Z' } })).taken, '2026:01:02 03:04:05Z');
});

test('impossible positions are left out', () => {
  const place = (latitude, longitude = [[1, 1], [0, 1], [0, 1]]) => {
    const { latitude: north, longitude: east } = readExif(exif({ gps: { 1: 'S', 2: [5, latitude], 3: 'E', 4: [5, longitude] } }));
    return [north, east];
  };
  assert.deepEqual(place([[2, 1], [30, 1], [0, 0]]), [-2.5, 1]);
  for (const value of [[[0, 0], [0, 0], [0, 0]], [[1, 0], [0, 1], [0, 1]], [[2, 1], [5, 0], [0, 1]], [[91, 1], [0, 1], [0, 1]]]) {
    assert.deepEqual(place(value), [undefined, undefined]);
  }
  assert.deepEqual(place([[2, 1], [0, 1], [0, 1]], [[181, 1]]), [undefined, undefined]);
  assert.equal(readExif(exif({ gps: { 1: 'N', 2: [5, [[1, 1]]] } })).latitude, undefined);
  near(readExif(exif({ gps: { 2: [10, [[-33, 1], [0, 1], [0, 1]]], 4: [10, [[151, 1], [0, 1], [0, 1]]] } })).latitude, -33);
  for (const value of [0, 9, 65535]) assert.equal(readExif(exif({ main: { 0x112: [3, [value]] } })).orientation, undefined);
});

test('damaged and hostile files never throw or hang', () => {
  const block = exif(sample);
  const files = [block, jpeg({ exif: block }), png({ exif: block }), webp({ exif: block }), avif({ exif: block }),
    avif({ exif: block, version: 1, split: true })];
  for (const file of files) {
    for (let length = 0; length < file.length; length++) readExif(file.slice(0, length));
    for (let at = 0; at < file.length; at++) {
      for (const value of [0, 1, 127, 255]) {
        const damaged = file.slice();
        damaged.fill(value, at, at + 1 + at % 4);
        readExif(damaged);
      }
    }
  }
  // Directories that point at themselves and at each other.
  for (const little of [true, false]) {
    const loop = exif({ main: { 0x10f: 'Acme', 0x8769: [4, [8]], 0x8825: [4, [8]] } }, little);
    assert.equal(readExif(loop).make, 'Acme');
  }
  // Text that claims 4 GB, and an iloc box that lists millions of empty extents.
  const long = exif({ main: { 0x10f: 'Acme Cameras' } });
  new DataView(long.buffer).setUint32(14, 0xffffffff, true);
  assert.equal(readExif(long).make, undefined);
  const started = performance.now();
  readExif(avif({ exif: block, version: 2, emptyItems: 200_000 }));
  assert.ok(performance.now() - started < 10_000);
});
