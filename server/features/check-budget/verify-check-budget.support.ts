/**
 * verify-check-budget's first three checks (A2b.16): the presets, the planner and spend per kind. Each runs against
 * the real server, database and routes through an `Impl` (./verify-check-budget.impl.ts).
 */
import { randomUUID } from 'node:crypto';
import { PRESET_SWITCHES, type CheckKind } from '@cuckcode/agent-runtime/checks';
import type { CheckBudgetView } from '../../../src/api/contract/index.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { checkBudgetHost } from './host.ts';
import { VIEW_DEPS } from './view.ts';
import { SMALL, assert, keysOf, tenant, type Fixture, type Impl } from './verify-check-budget.impl.ts';

/** (1) The presets resolve project < session < workflow, with the preset's switches (through the real routes). */
export async function presets(f: Fixture): Promise<void> {
  const base = `/v1/code/projects/${f.projects.presets}/check-budget`;
  const put = async (body: unknown) => {
    const answer = await f.call('PUT', `${base}/levels`, body);
    assert(answer.status === 200, `PUT levels answered ${String(answer.status)}: ${JSON.stringify(answer.json)}`);
  };
  const get = async (query: string) => (await f.call('GET', `${base}${query}`)).json as CheckBudgetView;
  const switchesOf = (view: CheckBudgetView) =>
    Object.fromEntries(view.switches.map((entry) => [entry.kind, entry.value]));
  const fresh = await get('');
  assert(fresh.preset === 'balanced' && fresh.presetFrom === 'default', 'a new project is not Balanced by default');
  await put({ scope: 'project', preset: 'conservative', switches: {} });
  const project = await get('');
  assert(project.preset === 'conservative' && project.presetFrom === 'project', 'the project level does not apply');
  assert(
    JSON.stringify(switchesOf(project)) === JSON.stringify(PRESET_SWITCHES.conservative),
    'Conservative switches differ',
  );
  await put({ scope: 'session', scopeId: 's-presets', preset: 'full', switches: {} });
  const session = await get('?sessionId=s-presets');
  assert(session.preset === 'full' && session.presetFrom === 'session', 'the session level does not beat the project');
  assert(JSON.stringify(switchesOf(session)) === JSON.stringify(PRESET_SWITCHES.full), 'Full switches differ');
  await put({ scope: 'workflow', scopeId: 'w-presets', preset: 'balanced', switches: { research: 'off' } });
  const workflow = await get('?sessionId=s-presets&workflowId=w-presets');
  assert(
    workflow.preset === 'balanced' && workflow.presetFrom === 'workflow',
    'the workflow level does not beat the session',
  );
  const research = workflow.switches.find((entry) => entry.kind === 'research');
  assert(research?.value === 'off' && research.from === 'workflow', 'the workflow switch does not apply');
  assert(switchesOf(workflow)['mutation'] === PRESET_SWITCHES.balanced.mutation, 'Balanced switches differ');
}

/** (2) A small task and a tripwire task get different checks, and the crew card's plans say why. */
export async function planner(f: Fixture, impl: Impl): Promise<void> {
  const host = checkBudgetHost(f.services, { userId: f.userId, orgId: f.orgId }, { planner: impl.planner });
  const base = { projectId: f.projects.plans, sessionId: 's-plans', workflowId: null, classified: null };
  const small = await host.plan({ ...base, subagentId: 'sub-docs', taskId: 'small', signals: SMALL });
  const sink = await host.plan({
    ...base,
    subagentId: 'sub-coder',
    taskId: 'sink',
    signals: { ...SMALL, files: ['server/features/ledger/repo.ts'], tripwireIds: ['tw-single-sink'], addsTests: true },
  });
  const runs = (plan: typeof small) =>
    plan.checks
      .filter((check) => check.run)
      .map((check) => check.kind)
      .join(',');
  assert(runs(small) !== runs(sink), `the two tasks got the same checks: ${runs(small)}`);
  assert(small.risk.level === 'low' && sink.risk.level === 'high', `risk ${small.risk.level} / ${sink.risk.level}`);
  const answer = await f.call('GET', `/v1/code/projects/${f.projects.plans}/check-budget/plans?sessionId=s-plans`);
  const cards = (
    answer.json as { data: { taskId: string; reasons: { code: string; detail: string }[]; summary: string }[] }
  ).data;
  const card = cards.find((entry) => entry.taskId === 'sink');
  assert(card !== undefined, 'the crew card has no plan for the tripwire task');
  assert(
    card.reasons.some((reason) => reason.code === 'tripwire' && reason.detail === 'tw-single-sink'),
    'the why names no tripwire',
  );
  assert(card.summary.includes('tw-single-sink'), `the card line does not say why: ${card.summary}`);
}

async function plantLedger(f: Fixture, projectId: string, feature: string, cost: number | null, gap: string | null) {
  await ledgerDb(f.services.db)
    .insertInto('ai_ledger')
    .values({
      id: randomUUID(),
      org_id: f.orgId,
      user_id: f.userId,
      project_id: projectId,
      account_id: null,
      account_label: null,
      model_id: gap === null ? 'anthropic/claude-haiku-5-5' : 'open/model-x',
      role: 'coder',
      tier: 'fast',
      feature,
      outcome: 'ok',
      cost_usd: cost === null ? null : String(cost),
      cost_gap: gap,
      pool_level: null,
      pool_owner_id: null,
      pool_position: null,
      hops: '[]',
      created_at: new Date(f.services.now().getTime() - 3_600_000),
      context: null,
      context_kind: null,
      session_id: null,
      task_id: null,
    })
    .execute();
}

/** (3) Spend per kind is the sum of the project's planted rows; an unpriced kind is named, never 0. */
export async function spend(f: Fixture, impl: Impl): Promise<void> {
  await plantLedger(f, f.projects.spend, 'supervisor', 0.0125, null);
  await plantLedger(f, f.projects.spend, 'supervisor', 0.0375, null);
  await plantLedger(f, f.projects.spend, 'plan-critic', 0.25, null);
  await plantLedger(f, f.projects.spend, 'research', null, 'no price for open/model-x');
  await plantLedger(f, f.projects.spend, 'agent', 4, null);
  await plantLedger(f, f.projects.other, 'supervisor', 7.5, null);
  const view = await tenant(f, (db) =>
    impl.readView(db, keysOf(f, f.projects.spend), f.services.now(), { ...VIEW_DEPS, spend: impl.spend }, f.userId),
  );
  const by = (kind: CheckKind) => view.spend.find((entry) => entry.kind === kind);
  assert(
    by('supervisor')?.costUsd === 0.05 && by('supervisor')?.calls === 2,
    `supervisor ${JSON.stringify(by('supervisor'))}`,
  );
  assert(by('planCritic')?.costUsd === 0.25, `planCritic ${JSON.stringify(by('planCritic'))}`);
  const research = by('research');
  assert(
    research?.costUsd === null && research.unpriced.includes('no price for open/model-x'),
    `research ${JSON.stringify(research)}`,
  );
  assert(by('mutation')?.measured === false && by('mutation')?.costUsd === null, 'an unmeasured kind shows a cost');
  const total = view.spend.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0);
  assert(Math.abs(total - 0.3) < 1e-9, `the kinds add to ${String(total)}, not the planted 0.30`);
}
