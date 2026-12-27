/**
 * The session rows of the composer's options menu (2026-11-24): the "Claude Code session" switch calls the same
 * runs-on endpoint the Session tab's button does, "Compact conversation" posts `compactCodeSession`, and `/compact
 * [focus]` is a composer command that posts it with the focus (or, on a Claude Code session, sends Claude Code's own
 * `/compact` as a message). A running session is refused with the reason. The command is in the registry's composer
 * list (so it appears in the slash menu).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ComposerMenu } from '@cuckcode/chat-ui';
import { commands } from '@cuckcode/ui/commands';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompactCodeSessionRequest, SetCodeSessionRunsOnRequest } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { HarnessMenu } from '../../../../src/app/code/harness/HarnessMenu.tsx';
import { useSessionActions } from '../../../../src/features/code/views/tools/use-session-actions.tsx';
import { TestProviders, createFakeLayoutController, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

function Harness({
  api,
  running,
  send,
  reload,
  focus,
}: {
  readonly api: Parameters<typeof useSessionActions>[0];
  readonly running: boolean;
  readonly send: (content: string) => void;
  readonly reload: () => void;
  readonly focus?: string;
}) {
  const actions = useSessionActions(api, { id: SAMPLE_SESSION_ID }, running, send, reload);
  return (
    <>
      <HarnessMenu sessionId={SAMPLE_SESSION_ID} running={running} />
      <ComposerMenu sections={[actions.rows]} modelName="Model" />
      <output aria-label="engine">{actions.engine?.kind ?? 'unread'}</output>
      <button
        type="button"
        onClick={() => {
          actions.compact(focus ?? '');
        }}
      >
        run-compact
      </button>
    </>
  );
}

function setup(
  options: {
    readonly running?: boolean;
    readonly focus?: string;
    readonly claude?: boolean;
    /** The server keeps a switch made mid-reply as pending (its answer says so) instead of applying it. */
    readonly pending?: boolean;
  } = {},
) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const sentRunsOn: SetCodeSessionRunsOnRequest[] = [];
  const compacted: CompactCodeSessionRequest[] = [];
  const send = vi.fn();
  const reload = vi.fn();
  // The server's answer follows the switch, as the real one does.
  let onClaude = options.claude === true;
  let waiting: { claudeCode?: boolean; ultracode?: boolean } | undefined;
  const api = {
    ...handle.client,
    getCodeSessionRunsOn: async (...args: Parameters<typeof handle.client.getCodeSessionRunsOn>) => {
      const base = {
        ...(await handle.client.getCodeSessionRunsOn(...args)),
        ...(waiting === undefined ? {} : { pending: waiting }),
      };
      return onClaude
        ? {
            ...base,
            peer: null,
            machine: null,
            engine: {
              kind: 'claude-code' as const,
              account: { id: 'a', label: 'Studio Max' },
              models: [],
            },
          }
        : { ...base, peer: null, machine: null, engine: { kind: 'agent' as const } };
    },
    setCodeSessionRunsOn: (...args: Parameters<typeof handle.client.setCodeSessionRunsOn>) => {
      sentRunsOn.push(args[1]);
      if (options.pending === true)
        waiting = {
          ...waiting,
          ...(args[1].claudeCode === undefined ? {} : { claudeCode: args[1].claudeCode }),
          ...(args[1].ultracode === undefined ? {} : { ultracode: args[1].ultracode }),
        };
      else if (args[1].claudeCode !== undefined) onClaude = args[1].claudeCode;
      return handle.client.setCodeSessionRunsOn(...args);
    },
    compactCodeSession: (...args: Parameters<typeof handle.client.compactCodeSession>) => {
      compacted.push(args[1]);
      return handle.client.compactCodeSession(...args);
    },
  };
  render(
    <TestProviders
      services={createTestServices({ api, apiHandle: handle })}
      layout={createFakeLayoutController('expanded')}
    >
      <Harness
        api={api}
        running={options.running ?? false}
        send={send}
        reload={reload}
        {...(options.focus === undefined ? {} : { focus: options.focus })}
      />
    </TestProviders>,
  );
  return { sentRunsOn, compacted, send, reload };
}

const openMenu = () => {
  fireEvent.click(screen.getByRole('button', { name: t('ui.composerMenu.triggerWithModel', { model: 'Model' }) }));
};

describe('the session rows of the options menu', () => {
  const harness = (name: string) => screen.findByRole('button', { name: t('code.agent.harness.label', { name }) });

  // 2026-11-28: the harness is chosen in the chat's Harness menu, always in view with its name; the composer's
  // menu keeps only what the harness itself takes (Carry the conversation, on Claude Code).
  it('the Harness menu says which harness answers and switches it through the runs-on endpoint', async () => {
    const { sentRunsOn } = setup();
    fireEvent.click(await harness(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    await waitFor(() => {
      expect(sentRunsOn).toEqual([{ peer: null, claudeCode: true }]);
    });
    expect(await harness(t('code.agent.harness.claudeCode'))).toBeTruthy();
  });

  it('the composer has no harness switch; Carry the conversation shows only on Claude Code', async () => {
    setup();
    openMenu();
    await screen.findByRole('button', { name: new RegExp(t('code.agent.options.compact')) });
    expect(screen.queryByRole('switch', { name: t('code.agent.options.claudeCodeSwitch') })).toBeNull();
    expect(screen.queryByRole('switch', { name: t('code.agent.options.claudeCarry') })).toBeNull();
    cleanup();
    setup({ claude: true });
    await harness(t('code.agent.harness.claudeCode'));
    openMenu();
    expect(await screen.findByRole('switch', { name: t('code.agent.options.claudeCarry') })).toBeTruthy();
  });

  // 2026-11-28: every Claude Code setting, Ultracode included; only while Claude Code answers.
  it('on Claude Code the composer offers Ultracode, and switching it PATCHes runs-on', async () => {
    const { sentRunsOn } = setup({ claude: true });
    await harness(t('code.agent.harness.claudeCode'));
    openMenu();
    const toggle = await screen.findByRole('switch', { name: t('code.agent.options.ultracode') });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(sentRunsOn).toContainEqual({ peer: null, ultracode: true });
    });
  });

  // 2026-11-28: after the switch the model menu kept the app's models and Auto routing (it read the session record
  // loaded with the page); the hook now hands the panels the live engine, which follows the switch at once.
  it('after the switch, the engine it hands the model menu is Claude Code at once', async () => {
    setup();
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'engine' })).toHaveTextContent('agent');
    });
    fireEvent.click(await harness(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    await waitFor(() => {
      expect(screen.getByRole('status', { name: 'engine' })).toHaveTextContent('claude-code');
    });
  });

  it('Compact conversation posts compactCodeSession', async () => {
    const { compacted, reload } = setup();
    openMenu();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(t('code.agent.options.compact')) }));
    await waitFor(() => {
      expect(compacted).toEqual([{}]);
    });
    // The divider comes from the session's history, so the transcript is reloaded.
    await waitFor(() => {
      expect(reload).toHaveBeenCalled();
    });
  });

  it('/compact with a focus posts it; on a Claude Code session it is sent as a message instead', async () => {
    const own = setup({ focus: 'keep the API design decisions' });
    fireEvent.click(screen.getByRole('button', { name: 'run-compact' }));
    await waitFor(() => {
      expect(own.compacted).toEqual([{ focus: 'keep the API design decisions' }]);
    });
    cleanup();
    const claude = setup({ focus: 'keep the API design decisions', claude: true });
    // Once the session's harness is known (the Harness menu names it).
    await harness(t('code.agent.harness.claudeCode'));
    fireEvent.click(screen.getByRole('button', { name: 'run-compact' }));
    expect(claude.send).toHaveBeenCalledWith('/compact keep the API design decisions');
    expect(claude.compacted).toEqual([]);
  });

  // 2026-11-29: settings change mid-turn and land when the reply ends.
  it('while a reply runs the harness still switches; the change waits, and the menu says after this reply', async () => {
    const { sentRunsOn } = setup({ running: true, pending: true });
    fireEvent.click(await harness(t('code.agent.harness.cuckCode')));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.agent.harness.claudeCodeItem') }));
    await waitFor(() => {
      expect(sentRunsOn).toEqual([{ peer: null, claudeCode: true }]);
    });
    expect(await harness(t('code.agent.harness.next', { name: t('code.agent.harness.claudeCode') }))).toBeTruthy();
  });

  it('while a reply runs Ultracode still switches, and its row says it applies after this reply', async () => {
    const { sentRunsOn } = setup({ running: true, claude: true, pending: true });
    await harness(t('code.agent.harness.claudeCode'));
    openMenu();
    const toggle = await screen.findByRole('switch', { name: t('code.agent.options.ultracode') });
    expect(toggle).toBeEnabled();
    expect(screen.getAllByText(t('code.agent.options.afterTurn')).length).toBeGreaterThan(0);
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(sentRunsOn).toContainEqual({ peer: null, ultracode: true });
    });
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: t('code.agent.options.ultracode') })).toBeChecked();
    });
  });

  it('refuses while a reply is running, and the command is in the composer’s list', async () => {
    const { compacted } = setup({ running: true });
    fireEvent.click(screen.getByRole('button', { name: 'run-compact' }));
    expect(await screen.findByText(t('code.agent.options.compactWhileRunning'))).toBeTruthy();
    expect(compacted).toEqual([]);
    expect(commands.forSurface('composer').some((command) => command.id === 'session.compact')).toBe(true);
  });
});
