/**
 * Terminal mode (2026-11-29): the chat header's switch swaps the chat for the session's harness's own terminal
 * and back, and while the terminal runs behind the chat the composer waits with the reason and the two ways on (Show
 * the terminal, End terminal session). Against the mock backend (its terminal runs no program) and a fake session
 * controller, on the desk (AgentPanel) and the phone (PhoneChat, where the terminal takes the whole view).
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { terminal: true } }),
);
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { handles, setup } from './terminal-mode.harness.tsx';

// jsdom has no canvas: the terminal's engine is a stand-in that only takes what it is given.
vi.mock('../../../../packages/ui/src/Code/Terminal/runtime.ts', () => ({
  createTerminalEngine: () => ({
    write: vi.fn(),
    clear: vi.fn(),
    focus: vi.fn(),
    selection: vi.fn(() => ''),
    update: vi.fn(),
    dispose: vi.fn(),
  }),
}));

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  for (const handle of handles.splice(0)) handle.dispose();
});

const terminalName = () =>
  t('code.agent.terminalMode.terminalLabel', { harness: t('code.agent.terminalMode.claudeCode') });

describe.each(['desk', 'phone'] as const)('terminal mode (%s)', (view) => {
  it('swaps the chat for the terminal and back; the composer waits while it runs, until it is ended', async () => {
    const user = userEvent.setup();
    const { open } = setup(view);
    const toggle = await screen.findByRole('button', { name: t('code.agent.terminalMode.openClaude') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('textbox')).toBeEnabled();

    // On: the terminal takes the chat's place (the conversation and its composer are gone), with End above it.
    await user.click(toggle);
    expect(await screen.findByRole('group', { name: terminalName() })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('Fix the cache')).toBeNull();
    expect(screen.getByRole('button', { name: t('code.agent.terminalMode.end') })).toBeInTheDocument();
    const back = screen.getByRole('button', { name: t('code.agent.terminalMode.showChat') });
    expect(back).toHaveAttribute('aria-pressed', 'true');

    // Off: the chat again (reloaded), the terminal still running behind it: the composer waits and says why.
    await user.click(back);
    expect(await screen.findByText('Fix the cache')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: terminalName() })).toBeNull();
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByText(t('code.agent.terminalMode.notice'))).toBeInTheDocument();
    expect(open).toHaveBeenCalledWith(SAMPLE_SESSION_ID);

    // Ended from the notice: the chat takes messages again.
    await user.click(screen.getByRole('button', { name: t('code.agent.terminalMode.end') }));
    await waitFor(() => {
      expect(screen.getByRole('textbox')).toBeEnabled();
    });
    expect(screen.queryByText(t('code.agent.terminalMode.notice'))).toBeNull();
    expect(screen.getByRole('button', { name: t('code.agent.terminalMode.openClaude') })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});
