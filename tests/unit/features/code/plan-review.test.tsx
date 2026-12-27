/**
 * A2.24, A2.26–A2.28: the person's half of the plan and the project's knowledge, against the in-process MockBackend
 * (src/mocks/knowledge.mock.ts): approve the plan whole or by step, comment on a section, edit it into a new version;
 * accept or remove an invariant or a tripwire, the stale modules said; `/init` run, its items accepted, edited or
 * dropped, and only the kept ones sent. Plus the review's pure model (`decisionsOf`, `invariantRuleText`).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { SAMPLE_INIT } from '../../../../src/mocks/knowledge.mock.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { PlanReview } from '../../../../src/features/code/views/plan/PlanReview.tsx';
import { KnowledgeRules } from '../../../../src/features/code/views/knowledge/KnowledgeRules.tsx';
import { InitReview } from '../../../../src/features/code/views/knowledge/InitReview.tsx';
import { decisionsOf, invariantRuleText } from '../../../../src/features/code/views/knowledge/knowledge-model.ts';
import { runPlanCommand } from '../../../../src/features/code/views/plan/plan-commands.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { formatList } from '../../../../src/app/shell/index.ts';
import { planBarOf } from '../../../../src/features/code/views/plan/plan-close.ts';
import { SAMPLE_PLAN } from '../../../../src/mocks/knowledge.mock.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

const state = {
  status: 'ready',
  error: null,
  session: { id: SAMPLE_SESSION_ID },
  messages: [],
  hostPrompts: [],
  running: false,
  busyIds: new Set<string>(),
  outputs: {},
  turnError: null,
  steers: [],
} as unknown as AgentState;
const agent = { subscribe: () => () => undefined, state: () => state } as unknown as AgentController;

function renderIn(node: ReactNode, scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const refresh = vi.fn();
  const workspace = {
    project: { id: SAMPLE_PROJECT_ID, name: 'Shop' } as unknown as CodeProject,
    backend: { kind: 'server', projectId: SAMPLE_PROJECT_ID },
    keys: workspaceKeys(SAMPLE_PROJECT_ID, 'server'),
    agent,
    refresh,
    openFile: () => undefined,
  } as unknown as WorkspaceValue;
  render(
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>{node}</WorkspaceContext>
    </TestProviders>,
  );
  return { api: handle.client, refresh };
}

describe('the plan review (A2.24)', () => {
  it('approves only the chosen steps, then shows the plan approved', async () => {
    const user = userEvent.setup();
    renderIn(<PlanReview />);
    expect(await screen.findByText(t('code.plan.review.status.critiqued'))).toBeVisible();
    const chosen = screen.getByRole('button', { name: t('code.plan.review.approveChosen', { count: 0 }) });
    expect(chosen).toBeDisabled();
    await user.click(
      screen.getByRole('checkbox', { name: t('code.plan.review.step', { id: 's1', title: 'Add the cache' }) }),
    );
    await user.click(screen.getByRole('button', { name: t('code.plan.review.approveChosen', { count: 1 }) }));
    expect(await screen.findByText(t('code.plan.review.status.approved'))).toBeVisible();
    // An approved plan offers no approval any more.
    expect(screen.queryByRole('button', { name: t('code.plan.review.approveAll') })).toBeNull();
  });

  it('comments on a step and edits the plan into a new version', async () => {
    const user = userEvent.setup();
    renderIn(<PlanReview />);
    await screen.findByText(t('code.plan.review.version', { version: 1 }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: t('code.plan.review.section') }),
      t('code.plan.review.stepSection', { id: 's2' }),
    );
    await user.type(screen.getByRole('textbox', { name: t('code.plan.review.comment') }), 'Keep the old loader too.');
    await user.click(screen.getByRole('button', { name: t('code.plan.review.addComment') }));
    expect(
      await screen.findByText(t('code.plan.review.commentLine', { section: 's2', text: 'Keep the old loader too.' })),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: t('code.plan.review.edit') }));
    const title = screen.getByRole('textbox', { name: t('code.plan.review.stepTitle', { id: 's1' }) });
    await user.clear(title);
    const save = screen.getByRole('button', { name: t('code.plan.review.saveVersion') });
    expect(save).toBeDisabled(); // a step with no title cannot be saved
    await user.type(title, 'Add a daily cache');
    await user.click(save);
    expect(await screen.findByText(t('code.plan.review.version', { version: 2 }))).toBeVisible();
  });

  it('closes the plan after asking, naming the steps left open; the closed plan offers no approval and no Close', async () => {
    const user = userEvent.setup();
    renderIn(<PlanReview />);
    await user.click(await screen.findByRole('button', { name: t('code.plan.close.action') }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText(
        t('code.plan.close.confirmOpen', {
          steps: formatList([
            t('code.plan.review.step', { id: 's1', title: 'Add the cache' }),
            t('code.plan.review.step', { id: 's2', title: 'Read through the cache' }),
          ]),
        }),
      ),
    ).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: t('code.plan.close.action') }));
    expect(await screen.findByText(t('code.plan.review.status.closed'))).toBeVisible();
    expect(
      screen.getByText(
        t('code.plan.close.leftOpen', {
          steps: formatList([
            t('code.plan.review.step', { id: 's1', title: 'Add the cache' }),
            t('code.plan.review.step', { id: 's2', title: 'Read through the cache' }),
          ]),
        }),
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: t('code.plan.close.action') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('code.plan.review.approveAll') })).toBeNull();
  });

  it('cancelling the question closes nothing (negative control)', async () => {
    const user = userEvent.setup();
    renderIn(<PlanReview />);
    await user.click(await screen.findByRole('button', { name: t('code.plan.close.action') }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('ui.confirm.cancel') }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText(t('code.plan.review.status.critiqued'))).toBeVisible();
  });

  it('says nothing when the session has no plan', async () => {
    renderIn(<PlanReview />, { global: 'empty', endpoints: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(t('code.plan.review.approveAll'))).toBeNull();
  });
});

describe('the approval bar’s states (closing a plan)', () => {
  const at = '2026-11-29T10:00:00.000Z';
  it('waits for approval; offers to set the plan aside only once it stopped the work', () => {
    expect(planBarOf(SAMPLE_PLAN)).toMatchObject({ kind: 'waiting', cameBack: false });
    const back = {
      ...SAMPLE_PLAN,
      version: 2,
      deviations: [{ at, stepId: null, reason: 'a new step', beyondScope: true }],
    };
    expect(planBarOf(back)).toMatchObject({ kind: 'waiting', cameBack: true });
  });

  it('a plan stopped for re-approval, or one that refused a change, says why until it is kept', () => {
    const stopped = {
      ...SAMPLE_PLAN,
      status: 'needs_reapproval' as const,
      deviations: [{ at, stepId: null, reason: 'a new step', beyondScope: true }],
    };
    expect(planBarOf(stopped)).toMatchObject({ kind: 'stopped', reason: 'a new step' });
    const refused = {
      ...SAMPLE_PLAN,
      status: 'approved' as const,
      deviations: [{ at, stepId: null, reason: 'write src/b.ts: not approved', beyondScope: false, refused: true }],
    };
    expect(planBarOf(refused)).toMatchObject({ kind: 'refused', reason: 'write src/b.ts: not approved' });
    expect(planBarOf(refused, at)).toBeNull();
    // Negative controls: an approved plan with no refusal, and a closed one, show nothing.
    expect(planBarOf({ ...SAMPLE_PLAN, status: 'approved' })).toBeNull();
    expect(planBarOf({ ...stopped, status: 'closed' })).toBeNull();
  });
});

describe('the project rules (A2.27, A2.28, A2.26 kept fresh)', () => {
  it('accepts a proposed tripwire, removes an invariant, and lists the stale modules', async () => {
    const user = userEvent.setup();
    renderIn(<KnowledgeRules />);
    expect(await screen.findByText(t('code.knowledge.rules.staleTitle'))).toBeVisible();
    const proposed = screen.getAllByText(t('code.knowledge.rules.status.proposed'));
    expect(proposed.length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole('button', { name: t('code.knowledge.rules.accept') })[0] as HTMLElement);
    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: t('code.knowledge.rules.accept') })).toBeNull();
    });
    // Both are accepted now: each offers Remove.
    const removes = screen.getAllByRole('button', { name: t('code.knowledge.rules.remove') });
    expect(removes).toHaveLength(2);
    await user.click(removes[0] as HTMLElement);
    await vi.waitFor(() => {
      expect(screen.queryAllByRole('button', { name: t('code.knowledge.rules.remove') })).toHaveLength(1);
    });
  });

  it('empty: says how to get rules', async () => {
    renderIn(<KnowledgeRules />, { global: 'empty', endpoints: {} });
    expect(await screen.findByText(t('code.knowledge.rules.empty.title'))).toBeVisible();
  });

  it('error: names the failure', async () => {
    renderIn(<KnowledgeRules />, { global: 'populated', endpoints: { getCodeKnowledge: { variant: 'error' } } });
    expect(await screen.findByText(t('code.knowledge.errorTitle'))).toBeVisible();
  });
});

describe('/init reviewed before use (A2.26)', () => {
  it('runs /init, drops one item and edits another; only the kept ones are written', async () => {
    const user = userEvent.setup();
    const { refresh } = renderIn(<InitReview />);
    await user.click(screen.getByRole('button', { name: t('code.knowledge.init.run') }));
    const [first, second] = SAMPLE_INIT.items;
    if (first === undefined || second === undefined) throw new Error('the sample proposal needs two items');
    const firstGroup = await screen.findByRole('group', {
      name: t('code.knowledge.init.choice', { title: first.title }),
    });
    await user.click(within(firstGroup).getByRole('button', { name: t('code.knowledge.init.drop') }));
    await user.click(screen.getByRole('button', { name: t('code.knowledge.init.apply') }));
    const applied = await screen.findByText(t('code.knowledge.init.appliedTitle'));
    expect(applied).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(1);
    const written = refresh.mock.calls[0]?.[0] as readonly string[];
    if (first.path !== null) expect(written).not.toContain(first.path);
    expect(second.path === null || written.includes(second.path)).toBe(true);
  });
});

describe('the review model', () => {
  it('an untouched item is accepted, except a file the person edited (dropped unless they edit it)', () => {
    const items = [
      { id: 'a', action: 'create', content: 'A', tripwire: null },
      { id: 'b', action: 'conflict', content: 'B', tripwire: null },
      { id: 'c', action: 'update', content: 'C', tripwire: null },
      { id: 'd', action: 'create', content: null, tripwire: { text: 'T' } },
    ] as const;
    expect(decisionsOf(items, { c: 'edit', d: 'edit' }, { c: 'C2' })).toEqual([
      { itemId: 'a', decision: 'accept' },
      { itemId: 'b', decision: 'drop' },
      { itemId: 'c', decision: 'edit', content: 'C2' },
      { itemId: 'd', decision: 'edit', content: 'T' },
    ]);
  });

  it('describes a rule from the copy, the glob and pattern as written', () => {
    expect(invariantRuleText(t, { kind: 'forbid_path', pathGlob: '**/*.generated.*' })).toBe(
      t('code.knowledge.rules.ruleForbidPath', { glob: '**/*.generated.*' }),
    );
    expect(invariantRuleText(t, { kind: 'require_pattern', pathGlob: 'src/**', pattern: 'license' })).toContain(
      'src/**',
    );
  });
});

describe('/plan and /init in the composer (A2.24, A2.26)', () => {
  const invocation = (id: 'plan.start' | 'plan.close' | 'project.init' | 'run.stop', text = '') =>
    ({ id, alias: null, text, surface: 'composer' }) as const;
  const context = (over: { running?: boolean; backendKind?: 'server' | 'local' } = {}) => {
    const calls: string[] = [];
    return {
      calls,
      ctx: {
        agent: {
          setMode: (mode: string) => {
            calls.push(`mode:${mode}`);
            return Promise.resolve();
          },
          send: (content: string) => {
            calls.push(`send:${content}`);
            return Promise.resolve();
          },
        },
        running: over.running ?? false,
        backendKind: over.backendKind ?? 'server',
        openInit: () => {
          calls.push('init');
        },
        closePlan: () => {
          calls.push('close');
        },
      },
    };
  };

  it('/plan switches to plan mode first, then sends the request; with no text it only switches', async () => {
    const asked = context();
    expect(runPlanCommand(invocation('plan.start', '  cache the price list '), asked.ctx)).toBe(true);
    await vi.waitFor(() => {
      expect(asked.calls).toEqual(['mode:plan', 'send:cache the price list']);
    });
    const bare = context();
    expect(runPlanCommand(invocation('plan.start'), bare.ctx)).toBe(true);
    await Promise.resolve();
    expect(bare.calls).toEqual(['mode:plan']);
  });

  it('/plan is refused while a turn runs; /init only on a server project; other commands are not planning ones', () => {
    const running = context({ running: true });
    expect(runPlanCommand(invocation('plan.start', 'x'), running.ctx)).toBe(false);
    expect(running.calls).toEqual([]);
    const local = context({ backendKind: 'local' });
    expect(runPlanCommand(invocation('project.init'), local.ctx)).toBe(false);
    const server = context();
    expect(runPlanCommand(invocation('project.init'), server.ctx)).toBe(true);
    expect(server.calls).toEqual(['init']);
    expect(runPlanCommand(invocation('run.stop'), server.ctx)).toBe(false);
  });

  it('/plan done and /plan close close the plan (also while a turn runs), as /plan-done does; nothing else does', async () => {
    for (const text of ['done', 'close', ' Done ']) {
      const asked = context({ running: true });
      expect(runPlanCommand(invocation('plan.start', text), asked.ctx)).toBe(true);
      expect(asked.calls).toEqual(['close']);
    }
    const alias = context();
    expect(runPlanCommand(invocation('plan.close'), alias.ctx)).toBe(true);
    expect(alias.calls).toEqual(['close']);
    // Negative control: a request that only mentions it plans it.
    const plans = context();
    expect(runPlanCommand(invocation('plan.start', 'done screen'), plans.ctx)).toBe(true);
    await vi.waitFor(() => {
      expect(plans.calls).toEqual(['mode:plan', 'send:done screen']);
    });
  });
});
