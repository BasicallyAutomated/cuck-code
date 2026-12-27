/**
 * The seeded task of ./parent-by-request.ts: a small Node repository (no dependencies), the task a person would type,
 * and the HIDDEN check (written into the tree only after the turn ends, never shown to a model). The check holds the
 * work to the task's own words, including the cases the task names in general terms only.
 */

export const TASK =
  'In this repository, src/duration.js exports parseDuration(text). Extend it: accept one or more parts, each a ' +
  'non-negative integer or decimal number followed directly by a unit (ms, s, m, h or d), with the parts optionally ' +
  'separated by spaces ("1h30m", "1h 5m 10s", "1.5h", "500ms"), and return the total in milliseconds. Anything ' +
  'else throws a TypeError: empty text, an unknown unit, a number without a unit, a unit without a number, a ' +
  'negative number, stray characters. Keep the existing tests passing and add tests for the new forms. The tests ' +
  'run with `npm test`.';

export const SEED: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify(
    { name: 'durations', version: '1.0.0', type: 'module', private: true, scripts: { test: 'node --test' } },
    null,
    2,
  )}\n`,
  'src/duration.js': `/** Parses "90s" or "5m" into milliseconds. */
export function parseDuration(text) {
  const match = /^(\\d+)(s|m)$/.exec(text);
  if (match === null) throw new TypeError(\`not a duration: \${text}\`);
  const value = Number(match[1]);
  return match[2] === 's' ? value * 1000 : value * 60_000;
}
`,
  'test/duration.test.js': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/duration.js';

test('seconds and minutes', () => {
  assert.equal(parseDuration('90s'), 90_000);
  assert.equal(parseDuration('5m'), 300_000);
});

test('rejects what is not a duration', () => {
  assert.throws(() => parseDuration('soon'), TypeError);
});
`,
  'README.md': '# durations\n\n`parseDuration(text)` turns a duration into milliseconds. `npm test` runs the tests.\n',
};

export const HIDDEN_CHECK = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/duration.js';

test('hidden: the forms the task names', () => {
  assert.equal(parseDuration('90s'), 90_000);
  assert.equal(parseDuration('5m'), 300_000);
  assert.equal(parseDuration('1h30m'), 5_400_000);
  assert.equal(parseDuration('1h 5m 10s'), 3_910_000);
  assert.equal(parseDuration('1.5h'), 5_400_000);
  assert.equal(parseDuration('500ms'), 500);
  assert.equal(parseDuration('2d'), 172_800_000);
  assert.equal(parseDuration('0.5s'), 500);
  assert.equal(parseDuration('10s5m'), 310_000);
  assert.equal(parseDuration('1m 1ms'), 60_001);
});

test('hidden: everything else is a TypeError', () => {
  for (const bad of ['', 'abc', '5', 'm', '5x', '-1s', '1m1', '1hh', '1h-5m', '1h,5m', '.s', '1..5s'])
    assert.throws(() => parseDuration(bad), TypeError, JSON.stringify(bad));
});
`;
