import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PDFDocument } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { original, revised, write } from '../scripts/pdfcompare.mjs';
import { compareWords } from '../tools/pdfcompare/changes.ts';
import { boxes, phrase, readWords } from '../tools/pdfcompare/words.ts';

async function read(bytes) {
  const doc = await getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/', verbosity: 0 }).promise;
  const reading = await readWords(doc, new AbortController().signal, () => {});
  await doc.loadingTask.destroy();
  return reading;
}
const tokens = words => ({
  text: words.map(word => word.text), start: words.map(word => word.start),
  clause: words.map(word => word.clause), broken: words.map(word => word.broken),
});
// Plain text for the comparison alone. A line is a paragraph, and ~ joins two halves of a split word.
function plain(text) {
  const result = { text: [], start: [], clause: [], broken: [] };
  for (const line of text.split('\n')) for (const [i, word] of line.trim().split(/\s+/).entries()) {
    result.text.push(word.replace('~', '-'));
    result.start.push(!i);
    result.clause.push(!i && /^\d+\.$/.test(word));
    result.broken.push(word.includes('~'));
  }
  return result;
}
const list = (a, b) => compareWords(a, b).changes.map(({ kind, a: [p, q], b: [r, s] }) => [kind, a.text.slice(p, q).join(' '), b.text.slice(r, s).join(' ')]);
const compare = (a, b) => list(plain(a), plain(b));

test('two drafts give the same changes in any layout', async () => {
  const [one, two, narrow] = await Promise.all([
    write(original, { header: 'Draft 1' }), write(revised, { header: 'Draft 2' }), write(revised, { header: 'Draft 2', size: 9, width: 420 }),
  ].map(async bytes => tokens((await read(await bytes)).words)));
  const ownership = ' Ownership ';
  const clause = 'The customer owns the final deliverables once it has paid for them in full. The supplier keeps its earlier tools.';
  const expected = [
    ['changed', '1', '2'],
    ['changed', '$48,000', '$52,500'],
    ['changed', '30', '45'],
    ['removed', '1.2 The customer will repay reasonable travel costs that it approved in advance.', ''],
    ['moved', '3.' + ownership + '3.1 ' + clause, '2.' + ownership + '2.1 ' + clause.replace('final', 'finished')],
    ['renumbered', '3.', '2.'],
    ['renumbered', '3.1', '2.1'],
    ['changed', 'final', 'finished'],
    ['renumbered', '2.', '3.'],
    ['renumbered', '2.1', '3.1'],
    ['added', '', '4.2 Any dispute goes first to mediation in Seattle.'],
  ];
  assert.deepEqual(list(one, two), expected);
  assert.deepEqual(list(one, narrow), expected);
  assert.deepEqual(list(one, one), []);
  const back = { removed: 'added', added: 'removed' };
  const sort = changes => changes.map(change => change.join('|')).sort();
  assert.deepEqual(sort(list(two, one)), sort(expected.map(([kind, a, b]) => [back[kind] ?? kind, b, a])));
});

test('amounts are never treated as clause numbers', async () => {
  const texts = ['Payment is due within', '30 Business Days after delivery.', '12.50 Dollars is the rate.'];
  const [a, b] = await Promise.all([texts, texts.map(text => text.replace('30', '90').replace('12.50', '19.50'))].map(async text => tokens((await read(await write(text))).words)));
  assert.deepEqual(list(a, b), [['changed', '30', '90'], ['changed', '12.50', '19.50']]);
});

test('typography and hyphens at the end of a line are not changes', () => {
  assert.deepEqual(compare('the “agree~ment” is the party’s ﬁrst non~exclusive one', 'the "agreement" is the party\'s first non-exclusive one'), []);
  assert.deepEqual(compare('an area of 10² feet', 'an area of 102 feet'), [['changed', '10²', '102']]);
  assert.deepEqual(compare('it re-signed', 'it resigned'), [['changed', 're-signed', 'resigned']]);
});

test('nearby edits join within a paragraph only', () => {
  assert.deepEqual(compare('pay one and two now', 'pay three and four now'), [['changed', 'one and two', 'three and four']]);
  assert.deepEqual(compare('keep one\ntwo more', 'keep three\nfour more'), [['changed', 'one', 'three'], ['changed', 'two', 'four']]);
});

// Whatever the edits, text outside the listed changes has to be the same on both sides.
test('no change goes unlisted', () => {
  let seed = 11;
  const random = n => (seed = seed * 48271 % 2147483647) % n;
  const words = 'the party shall pay supplier notice within days of written service and any term fee 30 60'.split(' ');
  const sentence = () => Array.from({ length: 3 + random(25) }, () => words[random(words.length)]).join(' ');
  for (let round = 0; round < 2000; round++) {
    const before = Array.from({ length: 1 + random(14) }, (_, i) => (random(2) ? i + 1 + '. ' : '') + sentence());
    const after = [...before];
    for (let edits = random(6); edits--;) {
      const at = random(after.length + 1);
      const kind = random(4);
      if (kind === 0) after.splice(at, 1);
      else if (kind === 1) after.splice(at, 0, sentence());
      else if (kind === 2) after.splice(at, 0, ...after.splice(random(after.length + 1), 1));
      else if (after[at]) after[at] = after[at].split(' ').map(word => random(6) ? word : words[random(words.length)]).join(' ');
    }
    if (!after.length) after.push('end');
    const [a, b] = [plain(before.join('\n')), plain(after.join('\n'))];
    const { changes, links } = compareWords(a, b);
    const rest = (text, side, from = 0, to = text.length, own = changes) => {
      const covered = new Set(own.flatMap(change => Array.from({ length: change[side][1] - change[side][0] }, (_, i) => change[side][0] + i)));
      return text.slice(from, to).filter((_, i) => !covered.has(from + i)).join(' ');
    };
    assert.equal(rest(a.text, 'a'), rest(b.text, 'b'), 'round ' + round);
    for (const move of changes.filter(change => change.kind === 'moved')) {
      const inner = changes.filter(change => change !== move);
      assert.equal(rest(a.text, 'a', ...move.a, inner), rest(b.text, 'b', ...move.b, inner), 'move in round ' + round);
    }
    for (const { kind, a: [p, q], b: [r, s] } of changes) {
      if (kind === 'renumbered') assert.ok([...a.clause.slice(p, q), ...b.clause.slice(r, s)].every(Boolean));
      if (kind === 'added') assert.equal(p, q);
      if (kind === 'removed') assert.equal(r, s);
    }
    for (const [x, y] of links) assert.equal(a.text[x], b.text[y]);
  }
});

test('boxes follow the displayed page when it is turned', async () => {
  const text = ['Plain words come before the target word here.'];
  const measure = value => value.length;
  const find = async turn => {
    const { words, pages } = await read(await write(text, { turn }));
    return [boxes(words.filter(word => word.text === 'target'), measure), pages[0]];
  };
  const [[upright], page] = await find(0);
  const [[turned], wide] = await find(90);
  assert.deepEqual([page.width, page.height, wide.width, wide.height], [612, 792, 792, 612]);
  const near = (a, b) => assert.ok(Math.abs(a - b) < .01, a + ' and ' + b);
  near(turned.left, 792 - upright.bottom);
  near(turned.right, 792 - upright.top);
  near(turned.top, upright.left);
  near(turned.bottom, upright.right);
  assert.ok(upright.top > 82 && upright.bottom < 96);
});

test('page numbers are left out and blank pages are reported', async () => {
  const many = Array.from({ length: 60 }, (_, i) => 'Paragraph ' + 'abcdefghij'[i % 10] + 'klmnop'[i / 10 | 0] + ' has a few words of its own.');
  const { words, pages, blank } = await read(await write(many, { header: 'Plan' }));
  assert.ok(pages.length > 1);
  assert.deepEqual(blank, []);
  assert.equal(phrase(words).match(/Plan/g).length, 1);
  assert.doesNotMatch(phrase(words), /\d|Page/);
});

test('amounts in a footer are compared on every page', async () => {
  const doc = async amounts => {
    const pdf = await PDFDocument.create();
    for (const amount of amounts) {
      const page = pdf.addPage([400, 400]);
      page.drawText('Line items', { x: 40, y: 300 });
      page.drawText('Page total ' + amount, { x: 40, y: 20, size: 9 });
    }
    return tokens((await read(await pdf.save())).words);
  };
  assert.deepEqual(list(await doc([100, 250, 300]), await doc([100, 275, 300])), [['changed', '250', '275']]);
});

test('the comparison depends only on its own folder and packages', () => {
  const root = 'tools/pdfcompare/';
  const files = readdirSync(root);
  for (const name of files) for (const [, target] of readFileSync(root + name, 'utf8').matchAll(/(?:from|import|url)\s*\(?\s*['"]([^'"]*)['"]/g)) {
    assert.ok(files.includes(target.replace(/^\.\//, '')) || ['diff', 'pdfjs-dist'].includes(target), name + ' imports ' + target);
  }
});
