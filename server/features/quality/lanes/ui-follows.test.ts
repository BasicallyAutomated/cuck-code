/**
 * The `ui-follows` turn-end check (2026-12-11 —
 * features left without their UI). A turn that changes what the person can use and no screen is sent back; a screen
 * changed with it, a reply that says first "No UI:", or a project without the config passes; twice sent back, the
 * turn ends as not done. Cuck Code's own config (.cuckcode/ui-follows.json) is the one the project runs.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUiFollows, uiFollowsVerdict, UI_FOLLOWS_RETURNS } from './ui-follows.ts';

const CONFIG = {
  contract: ['src/api/contract/**', 'server/core/config.ts'],
  ui: ['src/features/**/*.tsx', 'src/app/**/*.tsx', 'packages/ui/src/**/*.tsx'],
};
const verdict = (changed: readonly string[], lastText = 'Done.', returns = 0) =>
  uiFollowsVerdict({ changed, config: CONFIG, lastText, returns });

describe('the ui-follows check', () => {
  it('sends back a contract change with no screen (the "none" effort level that skipped the picker)', () => {
    const sent = verdict(['src/api/contract/code.ts', 'server/features/sessions/choice.ts']);
    expect(sent.verdict).toBe('return');
    if (sent.verdict === 'return') expect(sent.message).toMatch(/where they see it|in the UI/);
  });

  it('passes when a screen changed with it, and when nothing the person uses changed (negative controls)', () => {
    expect(verdict(['src/api/contract/code.ts', 'src/features/code/views/tools/AgentOptions.tsx']).verdict).toBe(
      'pass',
    );
    expect(verdict(['server/features/sessions/choice.ts']).verdict).toBe('pass');
    expect(
      uiFollowsVerdict({ changed: ['src/api/contract/code.ts'], config: null, lastText: '', returns: 0 }).verdict,
    ).toBe('pass');
  });

  it('passes a reply that says first it has nothing a person sees, and ends the turn after two sends', () => {
    expect(verdict(['server/core/config.ts'], 'No UI: an internal timeout the person never sets.').verdict).toBe(
      'pass',
    );
    expect(verdict(['server/core/config.ts'], 'Done. No UI was needed.').verdict).toBe('return');
    expect(verdict(['server/core/config.ts'], 'Done.', UI_FOLLOWS_RETURNS).verdict).toBe('halt');
  });

  it('reads Cuck Code’s own config', async () => {
    const config = await readUiFollows(path.resolve(import.meta.dirname, '../../../..'));
    expect(config?.contract).toContain('src/api/contract/**');
    expect(config?.ui.length).toBeGreaterThan(0);
  });
});
