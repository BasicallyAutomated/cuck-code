/**
 * Checking kits on the server (A4g.5): a workflow's kit — fixtures, goldens, a reference subject and a check — is
 * written into the project's sandbox and PROVEN there by the verifier's own mutation testing
 * (packages/agent-runtime/src/verifier/mutation.ts › runMutation): the check must pass on the subject as it is, catch
 * every mutant the agent planted, and catch the verifier's own mutants (a check that catches none proves nothing).
 * A refused kit is kept with why; a proven one is the workflow's kit until a newer one is proven.
 *
 * A run of the workflow writes its newest PROVEN kit into each sandbox it checks in (`/tmp/workflow-kit`, the
 * sandbox's scratch space, never the project's tree) before the first check, so the job loops item by item against it
 * (`wf.verify('check', ['node', '/tmp/workflow-kit/check.mjs', item])`), and the next batch reuses the same kit
 * without proving it again. The check runs with `node`; it finds its fixtures relative to itself.
 */
import { createHash } from 'node:crypto';
import {
  filesProgram,
  KIT_DIR,
  kitMutator,
  kitPath,
  kitProblem,
  kitVerdict,
  stableJson,
  type KitVerdict,
  type WorkflowKit,
} from '@cuckcode/agent-runtime/workflows';
import type { Kysely } from 'kysely';
import {
  runMutation,
  type DoneCommandPort,
  type VerifierWorkspace,
} from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { CodeWorkflowKitView, SaveCodeWorkflowKitRequest } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { sandboxSide, type SandboxSide } from './code-host.ts';
import { noteProblem } from './notes.ts';
import { workflowsDb, type WorkflowDb } from './repo.ts';
import { jsonOf, latestKit, projectFor, workflowRow } from './service.ts';

const WORK = '/work';
const CHECK_SECONDS = 120;
/** The verifier's own mutants, beside the planted ones. */
const EXTRA_MUTANTS = 6;

/** The rules a kit proof follows (the verifier's mutant switches mutation testing off). */
export interface KitRules {
  readonly mutation: boolean;
}
export const KIT_RULES: KitRules = { mutation: true };

export interface KitDeps {
  readonly side?: (services: AppServices, project: Parameters<typeof sandboxSide>[1]) => SandboxSide;
  readonly rules?: KitRules;
}

const execOf = (side: SandboxSide) => {
  const exec = side.exec;
  if (exec === undefined) throw new HttpError('unavailable', 'This sandbox cannot run a kit.');
  return exec;
};

/** Writes the kit's files into the sandbox's kit folder (replacing what was there). */
export async function writeKit(side: SandboxSide, kit: WorkflowKit): Promise<void> {
  const result = await execOf(side)(filesProgram(KIT_DIR, kit.files), WORK, CHECK_SECONDS);
  if (result.exitCode !== 0)
    throw new HttpError('unavailable', `The kit could not be written: ${result.stderr.slice(0, 400)}`);
}

/** The kit as stored (its files, subject, check and planted mutants), or the newest proven one. */
export async function provenKit(
  wdb: WorkflowDb,
  workflowId: string,
): Promise<{ readonly version: number; readonly sha: string; readonly kit: WorkflowKit } | null> {
  const row = await wdb
    .selectFrom('code_workflow_kits')
    .select(['version', 'sha', 'kit'])
    .where('workflow_id', '=', workflowId)
    .where('status', '=', 'proven')
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    version: row.version,
    sha: row.sha,
    kit: jsonOf<WorkflowKit>(row.kit, { files: [], subject: '', check: '', planted: [] }),
  };
}

/** The verifier's ports over one sandbox: the check run with node, files read with cat and written back. */
function verifierPorts(side: SandboxSide): { commands: DoneCommandPort; workspace: VerifierWorkspace } {
  const exec = execOf(side);
  return {
    commands: {
      async run(request) {
        const started = Date.now();
        const file = request.files?.[0] ?? null;
        if (file === null) return { status: 'error', detail: 'no check file', jobId: null, durationMs: 0 };
        const result = await exec(['node', file], WORK, Math.ceil((request.timeoutMs ?? CHECK_SECONDS * 1000) / 1000));
        const status = result.timedOut ? 'timed_out' : result.exitCode === 0 ? 'passed' : 'failed';
        return { status, detail: result.stderr.slice(-300) || null, jobId: null, durationMs: Date.now() - started };
      },
    },
    workspace: {
      async read(path) {
        const result = await exec(['cat', path], WORK, 30);
        return result.exitCode === 0 ? result.stdout : null;
      },
      async write(path, content) {
        const dir = path.slice(0, path.lastIndexOf('/'));
        const name = path.slice(dir.length + 1);
        const result = await exec(filesProgram(dir, [{ path: name, content }], false), WORK, 30);
        if (result.exitCode !== 0) throw new Error(`could not write ${path}: ${result.stderr.slice(0, 200)}`);
      },
    },
  };
}

/** Proves a kit in the sandbox (mutation testing), or says why not. */
export async function proveKit(
  side: SandboxSide,
  projectId: string,
  kit: WorkflowKit,
  rules: KitRules,
): Promise<{
  readonly verdict: KitVerdict;
  readonly planted: number;
  readonly caught: number;
  readonly surviving: readonly string[];
}> {
  await writeKit(side, kit);
  if (!rules.mutation) return { verdict: { proven: true }, planted: 0, caught: 0, surviving: [] };
  const ports = verifierPorts(side);
  const outcome = await runMutation(
    {
      id: 'kit',
      sessionId: '',
      projectId,
      changedPaths: [kitPath(kit.subject)],
      addedTests: [kitPath(kit.check)],
    },
    { maxMutants: kit.planted.length + EXTRA_MUTANTS, timeoutMs: CHECK_SECONDS * 1000 },
    { ...ports, mutator: kitMutator(kit, EXTRA_MUTANTS) },
    AbortSignal.timeout(15 * 60_000),
  );
  const verdict = kitVerdict(kit, outcome.report, outcome.blocking);
  return {
    verdict,
    planted: outcome.report.planted,
    caught: outcome.report.caught,
    surviving: outcome.report.surviving.map((mutant) => mutant.id),
  };
}

export async function saveKit(
  services: AppServices,
  principal: Principal,
  projectId: string,
  workflowId: string,
  body: SaveCodeWorkflowKitRequest,
  deps: KitDeps = {},
): Promise<CodeWorkflowKitView> {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const as = <T>(fn: (db: Kysely<CoreTables>, wdb: WorkflowDb) => Promise<T>): Promise<T> =>
    withTenant(services.db, tenant, (trx) => fn(trx, workflowsDb(trx)));
  const kit: WorkflowKit = { files: body.files, subject: body.subject, check: body.check, planted: body.planted };
  const problem = kitProblem(kit) ?? noteProblem(body.note);
  if (problem !== null) throw new HttpError('validation', problem);
  const { project, row } = await as(async (db, wdb) => {
    const opened = await projectFor(db, services, principal, projectId, 'work');
    return { project: opened, row: await workflowRow(wdb, opened.id, workflowId) };
  });
  const side = (deps.side ?? sandboxSide)(services, project);
  const proof = await proveKit(side, project.id, kit, deps.rules ?? KIT_RULES);
  const sha = createHash('sha256').update(stableJson(kit)).digest('hex');
  return as(async (_db, wdb) => {
    const last = await wdb
      .selectFrom('code_workflow_kits')
      .select('version')
      .where('workflow_id', '=', row.id)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    await wdb
      .insertInto('code_workflow_kits')
      .values({
        workflow_id: row.id,
        version: (last?.version ?? 0) + 1,
        kit: JSON.stringify(kit),
        sha,
        status: proof.verdict.proven ? 'proven' : 'refused',
        proof: JSON.stringify({
          reason: proof.verdict.proven ? null : proof.verdict.reason,
          planted: proof.planted,
          caught: proof.caught,
          surviving: proof.surviving,
        }),
        note: body.note.trim(),
        created_by: principal.userId,
        created_at: services.now(),
      })
      .execute();
    const view = await latestKit(wdb, row.id);
    if (view === null) throw new HttpError('server', 'The kit could not be read back.');
    return view;
  });
}
