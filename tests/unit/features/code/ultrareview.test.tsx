/**
 * Claude Code's Ultrareview in the composer (2026-11-28): the options menu offers it only on a session that runs
 * on Claude Code here (not on the app's agent, not in a projectless chat), disabled while a turn runs; its dialog says
 * the cost and the time and sends the chosen target (the branch, a PR number, a base), refusing one that is neither;
 * a running review shows its line; a finished one lists its findings (file, line, severity, title, explanation) and
 * "Fix these findings" sends them to the agent as one message; a failed one says why with what it printed.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ComposerMenu } from '@cuckcode/chat-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeUltrareview, StartCodeUltrareviewRequest } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import {
  SAMPLE_SESSION_ID,
  SAMPLE_ULTRAREVIEW_DONE,
  SAMPLE_ULTRAREVIEW_RUNNING,
} from '../../../../src/mocks/code.mock.ts';
import { useSessionActions } from '../../../../src/features/code/views/tools/use-session-actions.tsx';
import { UltrareviewStatus } from '../../../../src/features/code/views/tools/ultrareview/UltrareviewPanel.tsx';
import { fixMessage, targetOf, targetText } from '../../../../src/features/code/views/tools/ultrareview/model.ts';
import { TestProviders, createFakeLayoutController, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

function Harness({
  api,
  running,
  send,
  projectless,
}: {
  readonly api: Parameters<typeof useSessionActions>[0];
  readonly running: boolean;
  readonly send: (content: string) => void;
  readonly projectless: boolean;
}) {
  const actions = useSessionActions(api, { id: SAMPLE_SESSION_ID, projectless }, running, send, () => undefined);
  return (
    <>
      <ComposerMenu sections={[actions.rows]} modelName="Model" />
      {actions.ultrareview}
    </>
  );
}

function setup(
  options: {
    readonly claude?: boolean;
    readonly running?: boolean;
    readonly projectless?: boolean;
    readonly empty?: boolean;
  } = {},
) {
  const handle = createInProcessApiClient({
    scenario: {
      global: 'populated',
      endpoints: options.empty === false ? {} : { getCodeUltrareview: { variant: 'empty' } },
    },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const started: StartCodeUltrareviewRequest[] = [];
  const send = vi.fn();
  const api = {
    ...handle.client,
    getCodeSessionRunsOn: async (...args: Parameters<typeof handle.client.getCodeSessionRunsOn>) => {
      const base = await handle.client.getCodeSessionRunsOn(...args);
      return {
        ...base,
        peer: null,
        machine: null,
        engine:
          options.claude === false
            ? { kind: 'agent' as const }
            : { kind: 'claude-code' as const, account: { id: 'a', label: 'Studio Max' }, models: [] },
      };
    },
    startCodeUltrareview: (...args: Parameters<typeof handle.client.startCodeUltrareview>) => {
      started.push(args[1]);
      return handle.client.startCodeUltrareview(...args);
    },
  };
  render(
    <TestProviders
      services={createTestServices({ api, apiHandle: handle })}
      layout={createFakeLayoutController('expanded')}
    >
      <Harness api={api} running={options.running ?? false} send={send} projectless={options.projectless ?? false} />
    </TestProviders>,
  );
  return { started, send };
}

const openMenu = () => {
  fireEvent.click(screen.getByRole('button', { name: t('ui.composerMenu.triggerWithModel', { model: 'Model' }) }));
};
const action = () =>
  screen.findByRole('button', { name: new RegExp(t('code.agent.ultrareview.action').replace(/[()]/g, '\\$&')) });

describe('Ultrareview in the options menu', () => {
  it('is offered on Claude Code only, never on the agent or in a projectless chat', async () => {
    setup({ claude: false });
    openMenu();
    await screen.findByRole('button', { name: new RegExp(t('code.agent.options.compact')) });
    expect(screen.queryByRole('button', { name: /Ultrareview/ })).toBeNull();
    cleanup();
    setup({ projectless: true });
    openMenu();
    await screen.findByRole('button', { name: new RegExp(t('code.agent.options.compact')) });
    expect(screen.queryByRole('button', { name: /Ultrareview/ })).toBeNull();
    cleanup();
    setup();
    openMenu();
    expect(await action()).toBeTruthy();
  });

  it('waits while a turn runs', async () => {
    setup({ running: true });
    openMenu();
    expect((await action()).hasAttribute('disabled') || (await action()).getAttribute('aria-disabled') === 'true').toBe(
      true,
    );
    expect(screen.getByText(t('code.agent.ultrareview.busyTurn'))).toBeTruthy();
  });

  it('the dialog says the cost and the time, refuses a bad PR number and starts with the chosen target', async () => {
    const { started } = setup();
    openMenu();
    fireEvent.click(await action());
    const dialog = await screen.findByRole('dialog', { name: t('code.agent.ultrareview.title') });
    expect(within(dialog).getByText(t('code.agent.ultrareview.cost', { account: 'Studio Max' }))).toBeTruthy();
    expect(within(dialog).getByText(t('code.agent.ultrareview.duration'))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(t('code.agent.ultrareview.targetPr')) }));
    const field = within(dialog).getByRole('textbox', { name: new RegExp(t('code.agent.ultrareview.prNumber')) });
    fireEvent.change(field, { target: { value: '12; rm -rf /' } });
    fireEvent.click(within(dialog).getByRole('button', { name: t('code.agent.ultrareview.start') }));
    expect((await within(dialog).findAllByText(t('code.agent.ultrareview.prInvalid'))).length).toBeGreaterThan(0);
    expect(started).toEqual([]);
    fireEvent.change(field, { target: { value: '#42' } });
    fireEvent.click(within(dialog).getByRole('button', { name: t('code.agent.ultrareview.start') }));
    await waitFor(() => {
      expect(started).toEqual([{ target: '42' }]);
    });
    // The running review's line, at once (the start's answer).
    expect(await screen.findByText(t('code.agent.ultrareview.running'))).toBeTruthy();
    expect(screen.getByText(t('code.agent.ultrareview.runningOn', { target: targetText(t, '42') }))).toBeTruthy();
    expect(screen.getByRole('timer', { name: t('code.agent.ultrareview.elapsed') })).toBeTruthy();
    // One runs at a time: the menu says so.
    openMenu();
    expect(await screen.findByText(t('code.agent.ultrareview.busyReview'))).toBeTruthy();
  });

  it('a finished review read from the server shows how many it found', async () => {
    setup({ empty: false });
    expect(await screen.findByText(t('code.agent.ultrareview.found.other', { count: '2' }))).toBeTruthy();
  });
});

describe('a review’s line', () => {
  const renderStatus = (review: CodeUltrareview, busy = false) => {
    const onFix = vi.fn();
    render(
      <TestProviders services={createTestServices()} layout={createFakeLayoutController('compact')}>
        <UltrareviewStatus review={review} busy={busy} onFix={onFix} />
      </TestProviders>,
    );
    return onFix;
  };

  it('lists its findings and sends them to the agent as one message', async () => {
    const onFix = renderStatus(SAMPLE_ULTRAREVIEW_DONE);
    fireEvent.click(screen.getByRole('button', { name: t('code.agent.ultrareview.view') }));
    const dialog = await screen.findByRole('dialog');
    const list = within(dialog).getByRole('list', { name: t('code.agent.ultrareview.findings') });
    // Its rows (each row's meta is a list of its own).
    expect(
      within(list)
        .getAllByRole('listitem')
        .filter((item) => item.parentElement === list),
    ).toHaveLength(2);
    expect(within(list).getByText('divide() returns Infinity for a zero divisor')).toBeTruthy();
    expect(within(list).getByText('src/math.ts:12')).toBeTruthy();
    expect(within(list).getByText('high')).toBeTruthy();
    expect(within(list).getByText('src/math.test.ts')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: t('code.agent.ultrareview.fix') }));
    expect(onFix).toHaveBeenCalledTimes(1);
    const message = String(onFix.mock.calls[0]?.[0]);
    expect(message).toContain(t('code.agent.ultrareview.fixIntro'));
    expect(message).toContain('1. src/math.ts:12: divide() returns Infinity for a zero divisor');
    expect(message).toContain('2. src/math.test.ts: The rounding test asserts the old behaviour');
  });

  it('waits to send while a turn runs; hides until the next review', () => {
    renderStatus(SAMPLE_ULTRAREVIEW_DONE, true);
    expect(screen.getByRole('button', { name: t('code.agent.ultrareview.fix') })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: t('code.agent.ultrareview.hide') }));
    expect(screen.queryByText(t('code.agent.ultrareview.found.other', { count: '2' }))).toBeNull();
  });

  it('a failed review says why, its exit code and what it printed', () => {
    renderStatus({
      ...SAMPLE_ULTRAREVIEW_RUNNING,
      state: 'failed',
      endedAt: SAMPLE_ULTRAREVIEW_RUNNING.startedAt,
      exitCode: 1,
      error: 'Claude Code did not trust the project’s folder, so the review did not run.',
      stderrTail: 'Error: Workspace not trusted',
    });
    expect(screen.getByText(t('code.agent.ultrareview.failed'))).toBeTruthy();
    expect(screen.getByText(/did not trust/)).toBeTruthy();
    expect(screen.getByText(t('code.agent.ultrareview.exitCode', { code: 1 }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('code.agent.ultrareview.showOutput') }));
    expect(screen.getByText('Error: Workspace not trusted')).toBeTruthy();
  });

  it('a payload it could not read is shown as printed; no findings is said', () => {
    renderStatus({ ...SAMPLE_ULTRAREVIEW_DONE, findings: null, findingsTotal: 0, raw: 'No bugs found.' });
    expect(screen.getByText(t('code.agent.ultrareview.unread'))).toBeTruthy();
    expect(screen.getByText('No bugs found.')).toBeTruthy();
    cleanup();
    renderStatus({ ...SAMPLE_ULTRAREVIEW_DONE, findings: [], findingsTotal: 0 });
    expect(screen.getByText(t('code.agent.ultrareview.foundNone'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('code.agent.ultrareview.fix') })).toBeNull();
  });
});

describe('Ultrareview’s pure parts', () => {
  it('the target: the branch, a PR number (with or without #), a strict base', () => {
    expect(targetOf('branch', 'x', 'y')).toEqual({ target: null });
    expect(targetOf('pr', ' #1234 ', '')).toEqual({ target: '1234' });
    expect(targetOf('pr', '12a', '')).toEqual({ invalid: 'pr' });
    expect(targetOf('base', '', 'origin/main')).toEqual({ target: 'origin/main' });
    for (const bad of ['--post', 'a b', '$(id)', '../x', 'main..dev', ''])
      expect(targetOf('base', '', bad), bad).toEqual({ invalid: 'base' });
  });

  it('the fix message names an untitled or placeless finding plainly', () => {
    const message = fixMessage(t, [{ file: null, line: null, severity: null, title: '', description: 'why' }]);
    expect(message).toContain(`1. ${t('code.agent.ultrareview.fixGeneral')}: ${t('code.agent.ultrareview.untitled')}`);
    expect(message).toContain('why');
  });
});
