/**
 * verify-workflows (A4g.7; DESIGN § Verification › verify-workflows) through the REAL server, its routes and row-level
 * security, and a REAL sandbox (this machine's Docker, the coding image): every workflow below is saved and run over
 * HTTP, its passes exec'd in the project's sandbox, its `verify()` checks too. Agent steps go to a scripted model
 * through the session hosting (./verify-fixture.ts). Each check has a mutant that it catches:
 *
 *  1. a repeat-until loop stops at its maximum rounds — MUTANT: the driver's max guard removed (the loop asks for a
 *     4th round; the host refuses it, so the run does not finish at its max);
 *  2. an edited workflow re-runs only the changed steps — MUTANTS: a cache key that ignores the prompt (the edited
 *     step is served stale), and no cache at all (the untouched step runs again);
 *  3. workflow code cannot run in the server's process — negative control: an in-process code host is refused before
 *     its first pass; MUTANT: a gate that says yes to every host runs the script here (marker on this machine);
 *  4. a Frontier step inside a loop without a reason is refused — MUTANT: a loop-blind tier rule lets it run;
 *  5. a saved workflow is versioned and promotable to the org library — MUTANT: a promotion that copies the latest
 *     version instead of the one asked for.
 *
 * Then the library half (./verify-library.ts, checks 6–10): change notes, forks and their diff, descriptions checked
 * against the script (A4g.11); chained workflows started on an output with no polling, declared calls, placement
 * policies moving jobs to a second real runner (A4g.12); the supervisor flagging a loop that does not converge
 * (A4g.7); harnesses and agent proposals (A4g.4); checking kits proven by mutation testing and reused (A4g.5).
 *
 *   node server/features/workflows/verify-workflows.ts   (or scripts/verify/workflows.ts)
 */
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { DRIVER_SOURCE, stepKey, stepTier, type RunOptions } from '@cuckcode/agent-runtime/workflows';
import type {
  CodeWorkflow,
  CodeWorkflowLibrary,
  CodeWorkflowRun,
  CodeWorkflowSource,
} from '../../../src/api/contract/index.ts';
import { runSaved } from './run.ts';
import { promoteWorkflow, versionSource } from './service.ts';
import { workflowsDb } from './repo.ts';
import { inProcessSide, SCRIPTS } from './verify-scripts.ts';
import { startFixture, type Fixture } from './verify-fixture.ts';
import { libraryChecks } from './verify-library.ts';

const results: { readonly name: string; readonly ok: boolean }[] = [];
function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}\n`);
}
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const short = (run: CodeWorkflowRun) =>
  `${run.status} ${run.refusal?.code ?? ''} ${run.result ?? run.error ?? ''}`.slice(0, 240);

async function save(f: Fixture, name: string, source: string): Promise<CodeWorkflow> {
  const saved = await f.http<CodeWorkflow>('POST', `/v1/code/projects/${f.projectId}/workflows`, {
    name,
    description: '',
    source,
    note: 'Saved by the workflows proof',
  });
  if (saved.status !== 200) throw new Error(`save ${name}: ${String(saved.status)} ${JSON.stringify(saved.body)}`);
  return saved.body;
}
const run = async (f: Fixture, workflow: CodeWorkflow, args?: unknown): Promise<CodeWorkflowRun> =>
  (
    await f.http<CodeWorkflowRun>(
      'POST',
      `/v1/code/projects/${f.projectId}/workflows/${workflow.id}/runs`,
      args === undefined ? {} : { args: JSON.stringify(args) },
    )
  ).body;
const direct = (f: Fixture, workflow: CodeWorkflow, deps: Parameters<typeof runSaved>[5], args?: unknown) =>
  runSaved(
    f.services,
    f.principal,
    f.projectId,
    workflow.id,
    args === undefined ? {} : { args: JSON.stringify(args) },
    deps,
  );

/** 1 — a repeat-until loop stops at its maximum rounds. */
async function maxRounds(f: Fixture): Promise<void> {
  const workflow = await save(f, 'fix-until', SCRIPTS.repeatUntil);
  f.calls.length = 0;
  const done = await run(f, workflow);
  const stopsAtMax = (r: CodeWorkflowRun, calls: number) => {
    const result =
      r.result === null
        ? null
        : (JSON.parse(r.result) as { rounds?: number; stopped?: string; result?: { exitCode?: number } });
    return (
      r.status === 'done' &&
      result?.rounds === 3 &&
      result.stopped === 'max-rounds' &&
      result.result?.exitCode === 1 &&
      calls === 3 &&
      r.steps.filter((s) => s.kind === 'verify' && s.outcome === 'ran').length === 3
    );
  };
  check(
    'a repeat-until loop stops at its maximum rounds (3 agent steps, 3 real checks in the sandbox)',
    stopsAtMax(done, f.calls.length),
    short(done),
  );
  const without = DRIVER_SOURCE.replace('for (; round < max; round += 1) {', 'for (; ; round += 1) {');
  f.calls.length = 0;
  const mutant = await direct(f, await save(f, 'fix-until-m', `${SCRIPTS.repeatUntil}\n// m`), { driver: without });
  check(
    'MUTANT caught: a driver without its max guard does not stop at the max (the host refuses round 4; no 4th agent call)',
    without !== DRIVER_SOURCE &&
      !stopsAtMax(mutant, f.calls.length) &&
      mutant.refusal?.code === 'loop-over-max' &&
      f.calls.length === 3,
    short(mutant),
  );
}

/** 2 — an edited workflow re-runs only the changed steps. */
async function onlyChanged(f: Fixture): Promise<void> {
  const v1 = await save(f, 'abc', SCRIPTS.abc('second'));
  await run(f, v1);
  await save(f, 'abc', SCRIPTS.abc('second, edited'));
  f.calls.length = 0;
  const edited = await run(f, v1);
  const reran = (r: CodeWorkflowRun, prompts: readonly string[]) =>
    r.status === 'done' &&
    prompts.length === 2 &&
    prompts[0] === 'second, edited' &&
    (prompts[1] ?? '').startsWith('use answer: second, edited') &&
    r.steps.find((s) => s.key === 'a')?.outcome === 'cached';
  check(
    'an edited workflow re-runs only the changed step and the one that reads it (a cached)',
    reran(
      edited,
      f.calls.map((c) => c.prompt),
    ),
    short(edited),
  );
  const blind: NonNullable<RunOptions['cacheKey']> = (scope, need) =>
    Promise.resolve(sha(`${scope}:${stepKey(need.path, need.id)}`));
  for (const [label, cacheKey] of [
    ['a cache key that ignores the prompt', blind],
    ['no cache at all', () => Promise.resolve(null)],
  ] as const satisfies readonly (readonly [string, NonNullable<RunOptions['cacheKey']>])[]) {
    const m = await save(f, `abc-${label === 'no cache at all' ? 'nocache' : 'blind'}`, SCRIPTS.abc('second'));
    await direct(f, m, { cacheKey });
    await save(f, m.name, SCRIPTS.abc('second, edited'));
    f.calls.length = 0;
    const mutant = await direct(f, m, { cacheKey });
    check(
      `MUTANT caught: ${label}`,
      !reran(
        mutant,
        f.calls.map((c) => c.prompt),
      ),
      `${String(f.calls.length)} calls: ${f.calls
        .map((c) => c.prompt)
        .join(' | ')
        .slice(0, 160)}`,
    );
  }
}

/** 3 — workflow code cannot run in the server's process. */
async function notInProcess(f: Fixture): Promise<void> {
  const workflow = await save(f, 'where', SCRIPTS.where);
  const mark = `cc-wf-${crypto.randomUUID()}`;
  const ran = await run(f, workflow, { mark });
  const place = ran.result === null ? null : (JSON.parse(ran.result) as { host: string; pid: number });
  const inSandbox = (p: typeof place, m: string) => p !== null && p.pid > 0 && !existsSync(join('/tmp', m));
  check(
    'a workflow runs in the sandbox (its /tmp is its own: the marker it wrote is not on this machine)',
    ran.status === 'done' && inSandbox(place, mark),
    `${short(ran)} (this machine ${hostname()})`,
  );
  const markN = `cc-wf-${crypto.randomUUID()}`;
  const refused = await direct(f, workflow, { side: inProcessSide }, { mark: markN });
  check(
    "negative control: an in-process code host is refused before its first pass (nothing ran in the server's process)",
    refused.refusal?.code === 'not-a-sandbox' && !existsSync(join('/tmp', markN)),
    short(refused),
  );
  const markM = `cc-wf-${crypto.randomUUID()}`;
  const mutant = await direct(f, workflow, { side: inProcessSide, acceptCodeHost: () => true }, { mark: markM });
  const placeM = mutant.result === null ? null : (JSON.parse(mutant.result) as { host: string; pid: number });
  check(
    "MUTANT caught: a gate that says yes to every host runs the script in the server's process (marker here, pid is ours)",
    !inSandbox(placeM, markM) && existsSync(join('/tmp', markM)) && placeM?.pid === process.pid,
    short(mutant),
  );
  rmSync(join('/tmp', markM), { force: true });
}

/** 4 — a Frontier step inside a loop without a reason is refused. */
async function frontierInLoop(f: Fixture): Promise<void> {
  const bare = await save(f, 'frontier-loop', SCRIPTS.frontierLoop(''));
  f.calls.length = 0;
  const refused = await run(f, bare);
  const isRefused = (r: CodeWorkflowRun, calls: number) =>
    r.status === 'refused' && r.refusal?.code === 'frontier-in-loop' && calls === 0;
  check(
    'a Frontier step inside a for-each without a reason is refused (no model call)',
    isRefused(refused, f.calls.length),
    short(refused),
  );
  f.calls.length = 0;
  const reasoned = await run(
    f,
    await save(f, 'frontier-loop-r', SCRIPTS.frontierLoop(", reason: 'Strong failed twice on each file'")),
  );
  check(
    'control: the same step with a reason runs at Frontier',
    reasoned.status === 'done' && f.calls.every((c) => c.tier === 'frontier') && f.calls.length === 2,
    short(reasoned),
  );
  f.calls.length = 0;
  const mutant = await direct(f, bare, {
    tierRule: (need, soFar, policy) => stepTier({ ...need, path: [] }, soFar, policy),
  });
  check(
    'MUTANT caught: a loop-blind tier rule lets Frontier run inside the loop',
    !isRefused(mutant, f.calls.length),
    `${short(mutant)} calls ${String(f.calls.length)}`,
  );
}

/** 5 — a saved workflow is versioned and promotable to the org library. */
async function versionedAndPromoted(f: Fixture): Promise<void> {
  const v1Source = SCRIPTS.abc('one');
  const v1 = await save(f, 'promote-me', v1Source);
  const same = await save(f, 'promote-me', v1Source);
  const v2 = await save(f, 'promote-me', SCRIPTS.abc('two'));
  const source1 = await f.http<CodeWorkflowSource>(
    'GET',
    `/v1/code/projects/${f.projectId}/workflows/${v1.id}/versions/1`,
  );
  check(
    'saving: a changed script is the next version, an unchanged one is not, and version 1 is kept as it was',
    v1.latestVersion === 1 &&
      same.latestVersion === 1 &&
      v2.latestVersion === 2 &&
      v2.versions.length === 2 &&
      source1.body.source === v1Source,
    `${String(v1.latestVersion)} ${String(same.latestVersion)} ${String(v2.latestVersion)}`,
  );
  const promote = (sourceOf?: typeof versionSource) =>
    f.as((db) =>
      promoteWorkflow(db, f.services, f.principal, f.projectId, v1.id, { scope: 'org', version: 1 }, sourceOf),
    );
  const entry = await promote();
  const library = await f.http<CodeWorkflowLibrary>('GET', '/v1/code/workflow-library');
  const promoted = (e: { sha: string; version: number }) =>
    e.version === 1 &&
    e.sha === sha(v1Source) &&
    library.body.entries.some(
      (item) => item.scope === 'org' && item.name === 'promote-me' && item.sha === sha(v1Source),
    );
  check(
    'promoting version 1 puts exactly that script in the organisation’s library (read back over HTTP)',
    promoted(entry),
    JSON.stringify(entry).slice(0, 200),
  );
  const latest: typeof versionSource = (wdb, id) => versionSource(wdb, id, 2);
  const mutantEntry = await promote(latest);
  const libraryAfter = await f.as((db) =>
    workflowsDb(db)
      .selectFrom('code_workflow_library')
      .select(['sha'])
      .where('name', '=', 'promote-me')
      .executeTakeFirstOrThrow(),
  );
  check(
    'MUTANT caught: a promotion that copies the latest version instead of the one asked for',
    !(mutantEntry.sha === sha(v1Source) && libraryAfter.sha === sha(v1Source)),
    mutantEntry.sha.slice(0, 12),
  );
  await promote();
}

const fixture = await startFixture();
try {
  await maxRounds(fixture);
  await onlyChanged(fixture);
  await notInProcess(fixture);
  await frontierInLoop(fixture);
  await versionedAndPromoted(fixture);
  await libraryChecks(fixture, check);
} catch (error) {
  check('the proof ran to the end', false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  await fixture.stack.stop();
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(
  `\nverify-workflows: ${String(results.length - failed.length)}/${String(results.length)} passed\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
