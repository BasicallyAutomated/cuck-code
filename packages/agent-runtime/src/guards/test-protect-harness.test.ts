/**
 * A broken test setup is a reason to propose its fix (test 5b, 2026-11-27: `npm test` failed before running any test,
 * the agent fixed the script, the gate said "put them back", and the build finished with `npm test` broken). The
 * message for a test runner's config or a test script says so; the one for an existing test does not (its rule stays:
 * change the code, never the test).
 */
import { describe, expect, it } from 'vitest';
import { BROKEN_HARNESS, protectedChangesMessage, protectedMessage } from './test-protect.ts';

describe('a test setup that runs no tests', () => {
  it('is named as a reason to propose the fix when the runner config or the test script is touched', () => {
    expect(protectedMessage('vitest.config.ts', 'config')).toContain(BROKEN_HARNESS);
    const turnEnd = protectedChangesMessage(
      [{ path: 'package.json', kind: 'config', what: 'settings', flags: [] }],
      'abc',
    );
    expect(turnEnd).toContain(BROKEN_HARNESS);
    expect(BROKEN_HARNESS).toContain('propose_test_change');
  });

  it('is not offered for an existing test file (control: change the code, never the test)', () => {
    const test = protectedMessage('test/race.test.js', 'test');
    expect(test).not.toContain(BROKEN_HARNESS);
    expect(test).toContain('change the code, never the test');
    expect(
      protectedChangesMessage([{ path: 'test/race.test.js', kind: 'test', what: 'changed', flags: [] }], 'abc'),
    ).not.toContain(BROKEN_HARNESS);
  });
});
