/**
 * With `agents.personalization` and `agents.import` off, the Agents tab contributes no settings section: no
 * Personalization, no Import, so the dialog shows neither and their requests are never made.
 */
import { describe, expect, it, vi } from 'vitest';
import { feature } from '../../../../src/features/agents/feature.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: { personalization: false, import: false },
  }),
);

describe('agents settings switched off', () => {
  it('registers neither section', () => {
    const ids = (feature.settingsSections ?? []).map((section) => section.id);
    expect(ids).not.toContain('agents-personalization');
    expect(ids).not.toContain('agents-import');
  });
});
