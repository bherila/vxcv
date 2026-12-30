import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { withoutCounts } from './publish.mjs';

test('The policy for a new host omits the opt-in control and keeps the delivery notice', () => {
  const html = withoutCounts(readFileSync('pages/privacy.html', 'utf8'));
  assert.match(html, /id="usage-disabled"/);
  assert.doesNotMatch(html, /count-browsers|We count online|country and city|usage-choice/);
  assert.match(html, /Site delivery/);
  assert.throws(() => withoutCounts('<p>missing section</p>'));
});
