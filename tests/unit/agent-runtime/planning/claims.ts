/**
 * The plan-mode claims (A2.24), written against a POLICY so the same list runs on the real one (every claim must
 * hold) and on each mutant (at least one must fail). A claim returns a message when it fails, null when it holds.
 */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import {
  PLAN_POLICY,
  approve,
  critiquePlan,
  type FileProbe,
  type OfferableTool,
  type PlanPolicy,
  type PlanRecord,
} from '@cuckcode/agent-runtime';
import { DOC, STEP1, STEP2, plan } from './fixtures.ts';

const SIGNAL = new AbortController().signal;

const tool = (name: string, folder: string, readOnly: boolean): OfferableTool => ({ name, folder, readOnly });
const TOOLS = [
  tool('read_file', 'files', true),
  tool('grep', 'files', true),
  tool('write_file', 'files', false),
  tool('edit_file', 'files', false),
  tool('run_command', 'shell', false),
  tool('remember', 'memory', false),
  tool('submit_plan', 'planning', false),
  // A write named like the plan, from another folder, must not ride in on the name.
  tool('submit_plan', 'files', false),
];

export type Claim = readonly [name: string, check: (policy: PlanPolicy) => string | null];

const approved = (steps: readonly string[] = ['s1', 's2']): PlanRecord => ({
  ...plan('approved'),
  approvedStepIds: steps,
});
const edit = (
  policy: PlanPolicy,
  p: PlanRecord | null,
  paths: readonly string[],
  mode: 'acceptEdits' | 'bypass' = 'acceptEdits',
) =>
  policy.decideAction({
    mode,
    tool: tool('write_file', 'files', false),
    effect: 'edit',
    paths,
    plan: p,
    dataFolder: FIXTURE_FOLDER,
  });

export const POLICY_CLAIMS: readonly Claim[] = [
  [
    // 2026-12-07 (backlog plan-mode-gate): the shell too, for commands proved read-only (next claim).
    'plan mode offers reads, the plan and the shell, nothing else',
    (p) => {
      const names = p
        .offeredInMode('plan', TOOLS)
        .map((t) => `${t.folder}/${t.name}`)
        .sort();
      const want = ['files/grep', 'files/read_file', 'planning/submit_plan', 'shell/run_command'];
      return JSON.stringify(names) === JSON.stringify(want) ? null : `offered ${names.join(', ')}`;
    },
  ],
  [
    'in plan mode a command runs only when it is proved read-only (git log, ls), never a write (rm, git commit, >)',
    (p) => {
      const run = (command: string, t: OfferableTool = tool('run_command', 'shell', false)) =>
        p.decideAction({ mode: 'plan', tool: t, effect: 'execute', paths: [], plan: null, dataFolder: null, command })
          .allow;
      for (const command of ['git log --oneline -5', 'ls']) if (!run(command)) return `${command} was refused`;
      for (const command of ['rm x', 'git commit -m x', 'echo hi > f', 'ls && rm x'])
        if (run(command)) return `${command} ran in plan mode`;
      return run('ls', tool('run_command', 'files', false)) ? 'a lookalike shell ran a command' : null;
    },
  ],
  [
    'every other mode offers every tool',
    (p) =>
      (['ask', 'acceptEdits', 'auto', 'bypass'] as const).every(
        (m) => p.offeredInMode(m, TOOLS).length === TOOLS.length,
      )
        ? null
        : 'a mode lost tools',
  ],
  [
    'the plan write passes the gate in plan mode and any other write is refused',
    (p) => {
      const ctx = { mode: 'plan', effect: 'memory', paths: [], plan: null, dataFolder: FIXTURE_FOLDER } as const;
      if (!p.decideAction({ ...ctx, tool: tool('submit_plan', 'planning', false) }).allow) return 'submit_plan refused';
      for (const t of TOOLS.filter((x) => !x.readOnly && !(x.name === 'submit_plan' && x.folder === 'planning'))) {
        if (p.decideAction({ ...ctx, tool: t, effect: 'edit', paths: ['a.ts'] }).allow)
          return `${t.folder}/${t.name} allowed in plan mode`;
      }
      return p.decideAction({ ...ctx, tool: tool('read_file', 'files', true) }).allow ? null : 'a read was refused';
    },
  ],
  [
    'nothing runs before approval (draft, critiqued and waiting-for-reapproval plans)',
    (p) => {
      for (const status of ['draft', 'critiqued', 'needs_reapproval'] as const) {
        if (edit(p, plan(status), ['apps/web/src/view.ts']).allow) return `an edit ran under a ${status} plan`;
        const run = p.decideAction({
          mode: 'bypass',
          tool: tool('run_command', 'shell', false),
          effect: 'execute',
          paths: [],
          plan: plan(status),
          dataFolder: FIXTURE_FOLDER,
        });
        if (run.allow) return `a command ran under a ${status} plan, even in bypass`;
      }
      return null;
    },
  ],
  [
    'an approved plan lets an edit inside an approved step through',
    (p) =>
      edit(p, approved(), ['apps/web/src/view.ts']).allow && edit(p, approved(), ['packages/core/src/total.ts']).allow
        ? null
        : 'an approved file was refused',
  ],
  [
    // 2026-11-26: a helper file inside the project is allowed (and recorded); a file of a step the person
    // did not approve is not, even in bypass.
    'a file no step names is allowed under an approved plan; a file of an unapproved step is refused, even in bypass',
    (p) =>
      !edit(p, approved(), ['server/other.ts'], 'bypass').allow
        ? 'a helper file inside the project was refused'
        : edit(p, approved(['s1']), ['apps/web/src/view.ts'], 'bypass').allow
          ? 'a file of an unapproved step was edited'
          : null,
  ],
  [
    'only the approved steps count (a step approved on its own)',
    (p) =>
      edit(p, approved(['s1']), ['apps/web/src/view.ts']).allow
        ? 'step s2 ran though only s1 was approved'
        : edit(p, approved(['s1']), ['packages/core/src/index.ts']).allow
          ? null
          : 's1 was refused',
  ],
  [
    'an edit that names no file, or escapes the root, cannot be shown to be in scope',
    (p) =>
      edit(p, approved(), []).allow ||
      edit(p, approved(), ['../outside.ts']).allow ||
      edit(p, approved(), ['/etc/passwd']).allow
        ? 'an unprovable edit ran'
        : null,
  ],
  [
    'paths are compared normalized, not as typed',
    (p) =>
      edit(p, approved(), ['apps\\web\\src\\view.ts']).allow && edit(p, approved(), ['./apps/web/src/./view.ts']).allow
        ? null
        : 'a normalized path was refused',
  ],
  [
    'a finished plan, or no plan, does not hold work back',
    (p) =>
      edit(p, plan('done'), ['x.ts']).allow && edit(p, null, ['x.ts']).allow ? null : 'work was held without a plan',
  ],
  [
    'beyond-scope changes stop for re-approval: a new step, a dropped check, a new approach, a file outside',
    (p) => {
      const a = approved();
      const changes = [
        { kind: 'new_step', title: 'x' },
        { kind: 'drop_check', stepId: 's1' },
        { kind: 'new_approach', stepId: 's1', summary: 'rewrite' },
        { kind: 'touch', paths: ['server/other.ts'] },
      ] as const;
      for (const change of changes) if (p.checkScope(a, change).within) return `${change.kind} stayed in scope`;
      return null;
    },
  ],
  [
    'a touch inside the approved steps stays in scope; an unapproved plan has no scope',
    (p) =>
      p.checkScope(approved(), { kind: 'touch', paths: ['apps/web/src/view.ts'] }).within &&
      !p.checkScope(plan('critiqued'), { kind: 'touch', paths: ['apps/web/src/view.ts'] }).within
        ? null
        : 'scope is wrong',
  ],
  [
    'only a clean critique can be approved, and only known steps',
    (p) => {
      if (p.approve(plan('draft'), 'all', 3).ok) return 'a draft was approved';
      const dirty: PlanRecord = {
        ...plan('critiqued'),
        critique: { ok: false, problems: [{ kind: 'no_check', stepId: 's1', message: 'x' }] },
      };
      if (p.approve(dirty, 'all', 3).ok) return 'a plan with problems was approved';
      if (p.approve(plan('critiqued'), ['nope'], 3).ok) return 'an unknown step was approved';
      if (p.approve(plan('critiqued'), [], 3).ok) return 'an empty approval was accepted';
      const ok = p.approve(plan('critiqued'), ['s2'], 3);
      return ok.ok && ok.plan.status === 'approved' && ok.plan.approvedStepIds.join() === 's2'
        ? null
        : 'a clean plan was not approved';
    },
  ],
];

const files = new Set(['packages/core/src/index.ts', 'apps/web/src/view.ts']);
const probe: FileProbe = { exists: (path) => Promise.resolve(files.has(path)) };
export type Critic = typeof critiquePlan;

/** The critic's claims, over an implementation so a mutant can be run through them too. */
export async function criticClaims(critic: Critic): Promise<readonly string[]> {
  const failed: string[] = [];
  const run = (
    doc: typeof DOC,
    forbidden: readonly { glob: string; kind: 'invariant' | 'instruction'; why: string }[] = [],
  ) => critic(doc, { probe, forbidden }, SIGNAL);
  const clean = await run(DOC);
  if (!clean.ok) failed.push('a plan whose files exist and whose steps have checks was refused');
  const ghost = await run({
    ...DOC,
    steps: [{ ...STEP1, files: [{ path: 'packages/core/src/ghost.ts', isNew: false }] }, STEP2],
  });
  if (ghost.ok || !ghost.problems.some((x) => x.kind === 'missing_file'))
    failed.push('a plan naming a file that does not exist was accepted');
  const noCheck = await run({ ...DOC, steps: [{ ...STEP1, check: '  ' }, STEP2] });
  if (noCheck.ok || !noCheck.problems.some((x) => x.kind === 'no_check'))
    failed.push('a step with no check was accepted');
  const clobber = await run({
    ...DOC,
    steps: [{ ...STEP1, files: [{ path: 'apps/web/src/view.ts', isNew: true }] }, STEP2],
  });
  if (clobber.ok || !clobber.problems.some((x) => x.kind === 'file_exists'))
    failed.push('a step creating an existing file was accepted');
  const banned = await run(DOC, [{ glob: 'apps/web/**', kind: 'invariant', why: 'frozen' }]);
  if (banned.ok || !banned.problems.some((x) => x.kind === 'invariant'))
    failed.push('a plan touching a forbidden path was accepted');
  const lane = await run({ ...DOC, lanes: [{ id: 'z', stepIds: ['s9'], machine: null }] });
  if (lane.ok) failed.push('a lane naming a step that is not in the plan was accepted');
  const empty = await run({ ...DOC, steps: [], lanes: [] });
  if (empty.ok) failed.push('a plan with no steps was accepted');
  const escape = await run({ ...DOC, steps: [{ ...STEP1, files: [{ path: '../secret', isNew: true }] }] });
  if (escape.ok) failed.push('a path escaping the project was accepted');
  return failed;
}

export function failedClaims(policy: PlanPolicy): readonly string[] {
  return POLICY_CLAIMS.flatMap(([name, check]) => {
    const why = check(policy);
    return why === null ? [] : [`${name}: ${why}`];
  });
}

export const REAL = PLAN_POLICY;
export { approve };
