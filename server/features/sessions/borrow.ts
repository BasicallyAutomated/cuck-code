/**
 * The server's `SandboxLender` (A2.10): a chat session borrows a sandbox through the runner the code module uses
 * (CODE_RUNNER_ID, else the hub's runner), admitted through the machine's reservation like any other sandbox
 * (./../sandboxes/service.ts › ensure). Its folder is a person-scope project folder named by a fresh `scratch_id`;
 * handing it over creates the person's code project WITH that id (./../code/projects-service.ts), so the project's
 * sandbox is the one the chat used, files and all. Which sandbox a session borrowed is kept in
 * `agent_borrowed_sandboxes` (./migrations/0002), row-level-security per person, so a later turn or a restart finds
 * it again.
 */
import { randomUUID } from 'node:crypto';
import { readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { BorrowedSandbox, SandboxExec, SandboxLender } from '@cuckcode/agent-runtime/profiles';
import type { Kysely } from 'kysely';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, validation } from '../../core/errors.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { createProject } from '../code/projects-service.ts';
import { sandboxesOf } from '../sandboxes/module.ts';
import { ensureProjectDir, projectDir } from '../storage/root.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { projectsRoot } from '../storage/module.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type BorrowTables = {
  agent_borrowed_sandboxes: {
    session_id: string;
    user_id: string;
    scratch_id: string;
    runner_id: string;
    sandbox_id: string;
    handed_project_id: string | null;
    created_at: Date;
    updated_at: Date;
  };
};
type BorrowDb = Kysely<CoreTables & BorrowTables>;
type Row = BorrowTables['agent_borrowed_sandboxes'];

/** Where a borrowed sandbox's commands start (the runner mounts the project folder there). */
const WORK = '/work';
const DEFAULT_TIMEOUT_SECONDS = 300;

/** A folder below the work folder, refused when absolute or climbing out. */
function workDir(cwd: string | null): string {
  if (cwd === null || cwd === '' || cwd === '.') return WORK;
  const parts = cwd.split('/').filter((part) => part !== '' && part !== '.');
  if (cwd.startsWith('/') || parts.includes('..') || cwd.includes('\0'))
    throw validation('The folder must be inside the sandbox work folder.');
  return `${WORK}/${parts.join('/')}`;
}

const view = (row: Row): BorrowedSandbox => ({
  sandboxId: row.sandbox_id,
  startedAt: row.created_at.getTime(),
  projectId: row.handed_project_id,
});

/**
 * The borrowed sandbox's files are in the runner's own place for it (`<root>/person/<person>/<scratch id>`, the folder
 * `ensure` makes); the project it becomes lives in its readable folder (L.14, `project_folder_settings`). So at hand
 * over the files move there, whole, in place of the empty folder the project was made with: nothing is left behind,
 * nothing is deleted, and a project folder that already holds something is never overwritten.
 */
async function carryBorrowedFiles(
  services: AppServices,
  projectId: string,
  scratchId: string,
  userId: string,
): Promise<void> {
  const root = await projectsRoot(services);
  const from = projectDir(root, { id: scratchId, scope: 'personal', orgId: null, ownerId: userId });
  const to = await folderOfProject(services, projectId);
  if (to === null || path.resolve(to) === path.resolve(from)) return;
  if ((await readdir(from).catch(() => [] as string[])).length === 0) return;
  if ((await readdir(to).catch(() => [] as string[])).length > 0) return;
  await rm(to, { recursive: true, force: true });
  await rename(from, to);
}

export interface LenderOptions {
  /** A test's runner profile (default CODE_SANDBOX_PROFILE). */
  readonly profile?: string;
}

export function sandboxLender(services: AppServices, principal: Principal, options: LenderOptions = {}): SandboxLender {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const as = <T>(fn: (db: BorrowDb) => Promise<T>): Promise<T> =>
    withTenant(services.db, tenant, (trx) => fn(trx.$extendTables<BorrowTables>()));
  const runnerId = (): string => {
    const id = services.config.CODE_RUNNER_ID ?? services.config.FLEET_HUB_RUNNER_ID;
    if (id === undefined) throw new HttpError('unavailable', 'No sandbox runner is configured on this server.');
    return id;
  };
  const sandboxes = () => {
    const service = sandboxesOf(services);
    if (service === undefined) throw new HttpError('unavailable', 'Sandboxes are not ready on this server.');
    return service;
  };
  const rowOf = (session: AgentSession): Promise<Row | undefined> =>
    as((db) =>
      db.selectFrom('agent_borrowed_sandboxes').selectAll().where('session_id', '=', session.id).executeTakeFirst(),
    );

  /** Admits and starts (or finds running) the sandbox on `scratchId`'s folder. */
  async function ensure(runner: string, scratchId: string): Promise<string> {
    await ensureProjectDir(await projectsRoot(services), {
      id: scratchId,
      scope: 'personal',
      orgId: null,
      ownerId: principal.userId,
    });
    const started = await sandboxes().ensure({
      runnerId: runner,
      project: { scope: 'personal', ownerId: principal.userId, projectId: scratchId },
      profile: options.profile ?? services.config.CODE_SANDBOX_PROFILE,
      label: 'Chat · borrowed sandbox',
      priority: 'interactive',
    });
    return started.sandboxId;
  }

  async function borrow(session: AgentSession): Promise<{ readonly row: Row; readonly started: boolean }> {
    const existing = await rowOf(session);
    if (existing !== undefined) {
      // Started again if the runner stopped it while idle (same folder, same files).
      const sandboxId = await ensure(existing.runner_id, existing.scratch_id);
      if (sandboxId === existing.sandbox_id) return { row: existing, started: false };
      const updated = await as((db) =>
        db
          .updateTable('agent_borrowed_sandboxes')
          .set({ sandbox_id: sandboxId, updated_at: services.now() })
          .where('session_id', '=', session.id)
          .returningAll()
          .executeTakeFirstOrThrow(),
      );
      return { row: updated, started: false };
    }
    const runner = runnerId();
    const scratchId = randomUUID();
    const sandboxId = await ensure(runner, scratchId);
    const now = services.now();
    const row = await as((db) =>
      db
        .insertInto('agent_borrowed_sandboxes')
        .values({
          session_id: session.id,
          user_id: principal.userId,
          scratch_id: scratchId,
          runner_id: runner,
          sandbox_id: sandboxId,
          handed_project_id: null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow(),
    );
    return { row, started: true };
  }

  return {
    async current(session) {
      const row = await rowOf(session);
      return row === undefined ? null : view(row);
    },
    async borrow(session) {
      const { row, started } = await borrow(session);
      return { sandbox: view(row), started };
    },
    async exec(session, command, exec): Promise<SandboxExec> {
      const cwd = workDir(exec.cwd);
      const { row } = await borrow(session);
      return sandboxes().exec(
        row.runner_id,
        row.sandbox_id,
        ['sh', '-c', command],
        cwd,
        exec.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
      );
    },
    async handOver(session, name) {
      const row = await rowOf(session);
      if (row === undefined) throw validation('This chat has no sandbox to hand over: run something in one first.');
      if (row.handed_project_id !== null) {
        throw validation(`This sandbox is already the project ${row.handed_project_id}.`);
      }
      const project: CodeProject = await withTenant(services.db, tenant, (db) =>
        createProject(
          db,
          services,
          principal,
          { name, scope: 'personal', source: { kind: 'empty' } },
          {
            id: row.scratch_id,
          },
        ),
      );
      await carryBorrowedFiles(services, project.id, row.scratch_id, principal.userId);
      await as((db) =>
        db
          .updateTable('agent_borrowed_sandboxes')
          .set({ handed_project_id: project.id, updated_at: services.now() })
          .where('session_id', '=', session.id)
          .execute(),
      );
      return { projectId: project.id, name: project.name };
    },
  };
}
