/**
 * verify-check-budget's last two checks (A2b.16): switch-off suggestions, and the checks Conservative never skips.
 */
import {
  PRESET_SWITCHES,
  REVIEWER_SKIPPED_REASON,
  type CheckKind,
  type TaskSignals,
} from '@cuckcode/agent-runtime/checks';
import type { DoneDefinition, ReviewRequest, ReviewerPort } from '@cuckcode/agent-runtime';
import type { CheckBudgetView } from '../../../src/api/contract/index.ts';
import { checkBudgetHost } from './host.ts';
import { VIEW_DEPS } from './view.ts';
import { SMALL, assert, keysOf, tenant, type CheckName, type Fixture, type Impl } from './verify-check-budget.impl.ts';
import { planner, presets, spend } from './verify-check-budget.support.ts';

/** (4) A check that caught nothing in 20 runs is suggested off and stays on until a person accepts. */
async function suggest(f: Fixture, impl: Impl): Promise<void> {
  const host = checkBudgetHost(f.services, { userId: f.userId, orgId: f.orgId });
  for (let run = 0; run < 20; run += 1)
    await host.sink.record({
      kind: 'research',
      projectId: f.projects.suggest,
      sessionId: 's',
      taskId: null,
      caught: false,
      required: false,
    });
  for (let run = 0; run < 20; run += 1)
    await host.sink.record({
      kind: 'reviewer',
      projectId: f.projects.suggest,
      sessionId: 's',
      taskId: null,
      caught: run === 7,
      required: false,
    });
  const keys = keysOf(f, f.projects.suggest);
  const read = () => tenant(f, (db) => impl.readView(db, keys, f.services.now(), VIEW_DEPS, f.userId));
  const valueOf = (view: CheckBudgetView, kind: CheckKind) => view.switches.find((entry) => entry.kind === kind)?.value;
  const first = await read();
  assert(
    first.suggestions.some((entry) => entry.kind === 'research' && entry.runs === 20),
    'research is not suggested off',
  );
  assert(!first.suggestions.some((entry) => entry.kind === 'reviewer'), 'a check that caught something is suggested');
  const again = await read();
  assert(valueOf(again, 'research') === PRESET_SWITCHES.balanced.research, 'reading the page switched research off');
  assert(
    again.suggestions.some((entry) => entry.kind === 'research'),
    'the suggestion vanished without a decision',
  );
  const accepted = await f.call('POST', `/v1/code/projects/${f.projects.suggest}/check-budget/suggestions/research`, {
    decision: 'accept',
  });
  const after = accepted.json as CheckBudgetView;
  assert(accepted.status === 200 && valueOf(after, 'research') === 'off', 'accepting did not switch research off');
  assert(
    after.switches.find((entry) => entry.kind === 'research')?.from === 'project',
    "the accept is not the project's",
  );
}

/** (5) Conservative still runs what a push, a deploy, Full access or a line proof requires. */
async function required(f: Fixture, impl: Impl): Promise<void> {
  const put = await f.call('PUT', `/v1/code/projects/${f.projects.strict}/check-budget/levels`, {
    scope: 'project',
    preset: 'conservative',
    switches: {},
  });
  assert(put.status === 200, 'could not set Conservative');
  const host = checkBudgetHost(f.services, { userId: f.userId, orgId: f.orgId }, { planner: impl.planner });
  const plan = (taskId: string, signals: Partial<TaskSignals>) =>
    host.plan({
      projectId: f.projects.strict,
      sessionId: `s-${taskId}`,
      subagentId: null,
      taskId,
      workflowId: null,
      classified: null,
      signals: { ...SMALL, ...signals },
    });
  const runs = (p: Awaited<ReturnType<typeof plan>>, kind: CheckKind) =>
    p.checks.find((check) => check.kind === kind)?.run === true;
  const quiet = await plan('quiet', {});
  assert(
    !runs(quiet, 'verifierDepth') && !runs(quiet, 'research'),
    'Conservative runs optional checks on a quiet task',
  );
  assert(runs(await plan('push', { riskyActions: ['push'] }), 'reviewer'), 'a push skipped the reviewer');
  const deploy = await plan('deploy', { riskyActions: ['deploy'] });
  assert(runs(deploy, 'reviewer') && runs(deploy, 'verifierDepth'), 'a deploy skipped a required check');
  assert(
    runs(await plan('full', { riskyActions: ['fullAccess'] }), 'supervisor'),
    'Full access skipped the supervisor',
  );
  const proof = await plan('proof', { proofRequires: ['mutation', 'verifierDepth'], addsTests: true });
  assert(runs(proof, 'mutation') && runs(proof, 'verifierDepth'), 'a line proof was skipped');
  // Through the decorated ports: the reviewer really runs for the push, and the definition keeps every check.
  let reviews = 0;
  const reviewCount = (): number => reviews;
  const inner: ReviewerPort = { review: () => Promise.resolve(((reviews += 1), { verdict: 'allow' as const })) };
  const reviewer = host.reviewer(inner);
  const request = (sessionId: string, effect: 'vcs' | 'edit', target: string) =>
    ({
      session: { id: sessionId, projectId: f.projects.strict },
      task: 't',
      recent: [],
      action: { sessionId, tool: effect === 'vcs' ? 'git' : 'edit_file', effect, target, sessionRule: null },
      ledger: { kind: 'reviewerCheck', projectId: f.projects.strict, sessionId, checkId: 'c' },
    }) as unknown as ReviewRequest;
  const signal = new AbortController().signal;
  const pushed = await reviewer.review(request('s-push', 'vcs', 'git push origin main'), signal);
  assert(pushed.verdict === 'allow' && reviews === 1, 'the push was not reviewed');
  const edited = await reviewer.review(request('s-quiet', 'edit', 'src/lib/format.ts'), signal);
  assert(
    edited.verdict === 'escalate' && edited.reason === REVIEWER_SKIPPED_REASON && reviewCount() === 1,
    'a skipped reviewer allowed an edit',
  );
  const definition: DoneDefinition = {
    projectId: f.projects.strict,
    version: 1,
    checks: [
      { kind: 'build', id: 'build', command: 'true' },
      { kind: 'command', id: 'lint', label: 'lint', command: 'true', expectExit: 0 },
    ],
    required: ['build'],
    mutation: { enabled: false, maxMutants: 3, timeoutMs: 1000 },
    source: 'person',
    updatedAt: 0,
  };
  const deployed = await host.definition(
    () => Promise.resolve(definition),
    's-deploy',
    'deploy',
  )(f.projects.strict, signal);
  assert(deployed?.checks.length === 2, 'the deploy lost a definition check');
  const proved = await host.definition(
    () => Promise.resolve(definition),
    's-proof',
    'proof',
  )(f.projects.strict, signal);
  assert(proved?.mutation.enabled === true, "the proof's mutation testing was not run");
}

export const CHECKS: Readonly<Record<CheckName, (f: Fixture, impl: Impl) => Promise<void>>> = {
  presets: (f) => presets(f),
  planner,
  spend,
  suggest,
  required,
};
