/**
 * Terminal mode with the build's terminals off (`CAPABILITIES.code.terminal` pinned off): the chat header offers no
 * terminal switch, and the session's terminal is never even asked about.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { terminal: false } }),
);
import { t } from '../../../../src/copy/index.ts';
import { handles, setup } from './terminal-mode.harness.tsx';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe.each(['desk', 'phone'] as const)('terminal mode switched off (%s)', (view) => {
  it('offers no switch and asks nothing about the session’s terminal', async () => {
    let asked: MockInstance | undefined;
    setup(view, (api) => {
      asked = vi.spyOn(api, 'getCodeSessionTerminal');
    });
    expect(await screen.findByRole('textbox')).toBeEnabled();
    expect(screen.queryByRole('button', { name: t('code.agent.terminalMode.openClaude') })).toBeNull();
    expect(asked).toBeDefined();
    expect(asked).not.toHaveBeenCalled();
  });
});
