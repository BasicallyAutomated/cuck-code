/**
 * New chat's options menu is the one chat's (2026-12-11): the same rows as every open chat (src/app/code/options/AgentOptions.tsx) — the model,
 * the effort, the mode, memory and knowledge bases — held until the first message starts the chat, then its own: the
 * mode with the start (`startProjectlessChat { permissionMode }`), the effort set on it before the message is sent
 * (`updateCodeSession { effort }`). Against the in-process mock backend.
 *
 * Negative control: New chat's menu had only the model, memory, connectors and knowledge bases (no Effort or Mode).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { NewChatView } from '../../../../src/features/chat/NewChatView.tsx';
import { createChatTestEnv, disposeChatTestEnvs, stubJsdomScrollerHeight } from '../../chat/harness.tsx';
import { TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true },
    chat: { modelPicker: true, contextTools: true },
  }),
);

stubJsdomScrollerHeight();
beforeAll(async () => {
  await import('../../../../src/workers/markdown/pipeline.ts');
});
afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
  vi.restoreAllMocks();
});

describe('New chat’s options are the one chat’s', () => {
  it('offers the effort, the mode and memory, and its picks go with the chat it starts', async () => {
    const env = createChatTestEnv();
    const start = vi.spyOn(env.services.api, 'startProjectlessChat');
    const update = vi.spyOn(env.services.api, 'updateCodeSession');
    render(
      <TestProviders services={env.services}>
        <MemoryRouter initialEntries={['/chat']}>
          <NewChatView
            initialFocus={null}
            compact={false}
            touch={false}
            sendOnEnter
            composerRef={createRef()}
            scopeRef={createRef()}
            composerShortcuts=""
            short={false}
          />
        </MemoryRouter>
      </TestProviders>,
    );
    const field = await screen.findByRole('textbox');
    const trigger = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-ui="composer-menu-trigger"]');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    fireEvent.click(trigger);
    // The effort (the one chat's row): High.
    const [effort] = await screen.findAllByRole('group', { name: t('code.agent.options.effort') });
    fireEvent.click(within(effort as HTMLElement).getByRole('button', { name: t('code.agent.options.efforts.high') }));
    expect(screen.getByText(t('chat.agent.tools.useMemory'))).toBeTruthy();
    // The mode (the one chat's row): Accept edits.
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t('code.agent.options.mode')}(?!l)`) }));
    fireEvent.click(await screen.findByRole('radio', { name: new RegExp(`^${t('ui.code.chrome.mode.acceptEdits')}`) }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    fireEvent.change(field, { target: { value: 'Plan a trip' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1);
    });
    expect(start.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ permissionMode: 'acceptEdits' }));
    const chat = (await start.mock.results[0]?.value) as CodeSession;
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(chat.id, { effort: 'high' });
    });
  });
});
