import { describe, expect, it } from 'vitest';
import { modeVerdict } from '../../../packages/agent-runtime/src/gate.ts';
import { MODES, type Mode, type ToolEffect } from '../../../packages/agent-runtime/src/types.ts';

describe('the control effect (start_session, stop_session; 2026-12-07)', () => {
  it('has one verdict per mode: Plan refuses, Manual asks the person, the other three run', () => {
    const verdicts: Readonly<Record<Mode, string>> = {
      plan: 'refuse',
      ask: 'ask_person',
      acceptEdits: 'allow',
      auto: 'allow',
      bypass: 'allow',
    };
    expect([...MODES].sort()).toEqual(Object.keys(verdicts).sort());
    for (const mode of MODES) expect(modeVerdict(mode, 'control')).toBe(verdicts[mode]);
  });

  it('does not loosen any other effect', () => {
    const others: readonly ToolEffect[] = ['execute', 'vcs', 'network', 'memory'];
    for (const effect of others) {
      expect(modeVerdict('acceptEdits', effect)).toBe('ask_person');
      expect(modeVerdict('auto', effect)).toBe('ask_reviewer');
      expect(modeVerdict('ask', effect)).toBe('ask_person');
      expect(modeVerdict('plan', effect)).toBe('refuse');
    }
    expect(modeVerdict('acceptEdits', 'edit')).toBe('allow');
  });
});
