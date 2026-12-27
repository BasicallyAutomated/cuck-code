/**
 * The Code tab with its tool switches off (`code.terminal` and `code.tests` pinned off, the workspace on): the
 * palette offers only Go to file, so no command can open a terminal or start a run.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, terminal: false, tests: false },
  }),
);
import { feature } from '../../../../src/features/code/feature.ts';

describe('code.terminal and code.tests off', () => {
  it('the palette offers Go to file only', () => {
    expect(feature.commands?.map((command) => command.id)).toEqual(['code.goToFile']);
    expect(feature.nav?.icon).toBe('routeCode');
  });
});
