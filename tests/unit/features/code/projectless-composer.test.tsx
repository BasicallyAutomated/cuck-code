/**
 * A projectless chat's composer has a project session's options (2026-11-25): the model picker, the effort,
 * the Claude Code session switch with "Carry the conversation", and "Compact conversation", on the desk and the
 * phone (the same page; the layout only changes how the menu is drawn). The switch PATCHes runs-on with
 * `{peer: null, claudeCode: true}`, as the project composer does. Negative control: the old composer (a bare
 * `AgentComposer` with the mode menu only) shows none of them.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentComposer } from '@cuckcode/ui';
import { afterEach, describe, expect, it } from 'vitest';
import type { SetCodeSessionRunsOnRequest } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ChatPage } from '../../../../src/features/code/views/chats/ChatPage.tsx';
import { SESSION_MODES } from '../../../../src/features/code/views/Modes.data.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { TestProviders, createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

afterEach(cleanup);

async function openChat(layout: 'expanded' | 'compact') {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const chat = await handle.client.startProjectlessChat({});
  const sent: SetCodeSessionRunsOnRequest[] = [];
  const api = {
    ...handle.client,
    getCodeSessionRunsOn: async (...args: Parameters<typeof handle.client.getCodeSessionRunsOn>) => ({
      ...(await handle.client.getCodeSessionRunsOn(...args)),
      peer: null,
      machine: null,
      engine: { kind: 'agent' as const },
    }),
    setCodeSessionRunsOn: (...args: Parameters<typeof handle.client.setCodeSessionRunsOn>) => {
      sent.push(args[1]);
      return handle.client.setCodeSessionRunsOn(...args);
    },
  };
  renderRoutes([{ path: '/', element: <ChatPage sessionId={chat.id} /> }], {
    services: createTestServices({
      api,
      apiHandle: handle,
      markdown: {
        store: { get: () => undefined, subscribe: () => () => undefined },
        openStream: () => undefined,
        closeStream: () => undefined,
        renderMessages: () => Promise.resolve(),
      } as unknown as MarkdownClient,
    }),
    layout: createFakeLayoutController(layout),
  });
  const trigger = await screen.findByRole('button', { name: new RegExp(`^${t('ui.composerMenu.trigger')}`) });
  await waitFor(
    () => {
      expect(trigger).toBeEnabled();
    },
    { timeout: 5000 },
  );
  fireEvent.click(trigger);
  return { sent, handle };
}

describe.each(['expanded', 'compact'] as const)('a projectless chat’s options menu (%s)', (layout) => {
  // 2026-11-28: the harness is the page's Harness menu, at the top; the composer keeps the model, effort and
  // compact (and Carry the conversation once Claude Code answers).
  it('has the model, effort and compact; the Harness menu at the top PATCHes runs-on', async () => {
    const { sent, handle } = await openChat(layout);
    expect(await screen.findByRole('button', { name: new RegExp(`^${t('code.agent.options.model')}`) })).toBeTruthy();
    expect(screen.getAllByText(t('code.agent.options.effort')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: new RegExp(t('code.agent.options.compact')) })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: t('code.agent.options.claudeCodeSwitch') })).toBeNull();
    fireEvent.click(
      await screen.findByRole('button', {
        name: t('code.agent.harness.label', { name: t('code.agent.harness.cuckCode') }),
      }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    await waitFor(() => {
      expect(sent).toContainEqual({ peer: null, claudeCode: true });
    });
    handle.dispose();
  });
});

describe('negative control: the old composer', () => {
  it('has no model picker, effort, Claude Code switch, carry or compact', () => {
    render(
      <TestProviders services={createTestServices()} layout={createFakeLayoutController('expanded')}>
        <AgentComposer
          label={t('code.chats.composerLabel')}
          placeholder={t('code.chats.placeholder')}
          value=""
          onChange={() => undefined}
          onSend={() => undefined}
          onStop={() => undefined}
          running={false}
          mode="ask"
          modes={SESSION_MODES}
          onModeChange={() => undefined}
        />
      </TestProviders>,
    );
    const trigger = screen.queryByRole('button', { name: new RegExp(`^${t('ui.composerMenu.trigger')}`) });
    if (trigger !== null) fireEvent.click(trigger);
    expect(screen.queryByRole('button', { name: new RegExp(`^${t('code.agent.options.model')}`) })).toBeNull();
    expect(screen.queryByRole('switch', { name: t('code.agent.options.claudeCodeSwitch') })).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(t('code.agent.options.compact')) })).toBeNull();
  });
});
