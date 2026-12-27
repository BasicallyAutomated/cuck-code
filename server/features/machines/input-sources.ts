/**
 * A built-in worker's local-input sources, kept by the SERVER (hub-linked workers; src/api/contract/worktrees.ts ›
 * DeviceInputSource; ./migrations/0010 `machine_input_sources`). A CLI worker keeps its own sources on its device
 * (`{command} tree inputs set`, ./worktree-inputs.ts); a worker built into an AutoHUB agent has no CLI, so a person
 * sets its sources here and each `tree.create` to that device carries them (`TreeCreateMessage.source`):
 *
 *   GET /v1/machines/:machineId/worktree-input-sources              anyone who sees the machine; sources of projects
 *                                                                   they cannot read are left out
 *   PUT /v1/machines/:machineId/worktree-input-sources/:projectId   the machine's manager, with the project's `work`
 *
 * Refused (`validation`) for a folder the ONE deny-list refuses for the device's platform
 * (packages/tool-host/src/protocol/input-sources.ts: roots, system and credential folders, keyrings, browser
 * profiles), for any folder linked whole (a per-input folder, each `<root>/<declared input>`) that is refused or holds
 * a refused one (`inputLocationRefusal`: `/home/riley`, `/var`, `C:\ProgramData`), and for a key that
 * is not one of the project's declared inputs; `conflict` for a machine that is not a built-in worker (its own CLI
 * keeps its sources, and they keep working). The device checks again, with its own data folders and real paths.
 * Read-only intent is recorded (`read_only`, always true).
 */
import type { Kysely } from 'kysely';
import type { DeviceInputSource, DeviceInputSources } from '../../../src/api/contract/index.ts';
import { deviceInputSourcesSchema, setDeviceInputSourceRequestSchema } from '../../../src/api/worker/http/worktrees.ts';
import {
  inputLocationRefusal,
  inputSourceRefusal,
  type InputSourcePlatform,
} from '../../../packages/tool-host/src/protocol/input-sources.ts';
import type { TreeInputSourceOrder } from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import type { MachinesPanel } from './panel.ts';
import type { MachineRecord, MachinesDb } from './repo.ts';
import { actorFor } from './service.ts';
import { projectAccess } from './trees/routes.ts';
import { declaredInputs } from './worktree-inputs.ts';

/** The device's platform as the deny-list reads it (anything it does not name is read as POSIX). */
export function platformOf(os: string): InputSourcePlatform {
  const lower = os.toLowerCase();
  if (lower === 'windows' || lower === 'win32') return 'windows';
  if (lower === 'macos' || lower === 'darwin') return 'macos';
  return 'linux';
}

/** `root` joined with a declared input path, in the device's spelling (the input's glob part kept as written). */
function joined(root: string, input: string, platform: InputSourcePlatform): string {
  const sep = platform === 'windows' ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  return `${base}${sep}${platform === 'windows' ? input.replaceAll('/', '\\') : input}`;
}

/**
 * Why a source is refused, or null: every folder (the root, each per-input folder, each `<root>/<input>` the root
 * would provide) against the deny-list for the device's platform. The server does not know the device's own data
 * folders: the device applies those (and real paths).
 */
export function sourceRefusal(
  source: { readonly root: string | null; readonly paths: Readonly<Record<string, string>> },
  declared: readonly string[],
  platform: InputSourcePlatform,
): string | null {
  const ctx = { platform, ownDataDirs: [] } as const;
  // The root is never linked, only each `<root>/<input>` under it; those, and each per-input folder, are linked whole,
  // so a folder that HOLDS a refused one (`/home/riley`, `C:\ProgramData`) is refused there too (review F1).
  const check = (folder: string, what: string, linked: boolean): string | null => {
    const refusal = linked ? inputLocationRefusal(folder, ctx) : inputSourceRefusal(folder, ctx);
    return refusal === null ? null : `${what} "${folder}" is not allowed as a source (${refusal}).`;
  };
  for (const key of Object.keys(source.paths))
    if (!declared.includes(key)) return `"${key}" is not one of the project's declared local inputs.`;
  if (source.root !== null) {
    const bad = check(source.root, 'The folder', false);
    if (bad !== null) return bad;
    for (const input of declared) {
      if (Object.hasOwn(source.paths, input)) continue;
      const under = check(joined(source.root, input, platform), 'The input location', true);
      if (under !== null) return under;
    }
  }
  for (const [input, folder] of Object.entries(source.paths)) {
    const bad = check(folder, `The folder for ${input}`, true);
    if (bad !== null) return bad;
  }
  return null;
}

const pathsOf = (value: unknown): Readonly<Record<string, string>> => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
};

async function sourcesOf(db: MachinesDb, machineId: string): Promise<readonly DeviceInputSource[]> {
  const rows = await db
    .selectFrom('machine_input_sources')
    .selectAll()
    .where('machine_id', '=', machineId)
    .orderBy('project_id')
    .execute();
  return rows.map((row) => ({
    projectId: row.project_id,
    root: row.root,
    paths: pathsOf(row.paths),
    readOnly: true,
    updatedAt: new Date(row.updated_at).toISOString(),
    updatedBy: row.updated_by,
  }));
}

/**
 * The source a `tree.create` carries to `machine` for `projectId`: only for a built-in worker (`pairedVia` `hub`),
 * re-checked against the deny-list and the project's CURRENT declared inputs (a stored folder that no longer passes
 * is never sent); null when there is none.
 */
export async function sourceOrderFor(
  db: MachinesDb,
  core: Kysely<CoreTables>,
  machine: MachineRecord,
  projectId: string,
): Promise<TreeInputSourceOrder | null> {
  if (machine.pairedVia !== 'hub') return null;
  const row = await db
    .selectFrom('machine_input_sources')
    .selectAll()
    .where('machine_id', '=', machine.id)
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const declared = await declaredInputs(core, projectId);
  const paths = Object.fromEntries(Object.entries(pathsOf(row.paths)).filter(([key]) => declared.includes(key)));
  const source = { root: row.root, paths };
  if (sourceRefusal(source, declared, platformOf(machine.os)) !== null) return null;
  return source.root === null && Object.keys(paths).length === 0 ? null : source;
}

export function inputSourceRoutes(
  routes: Routes,
  app: AppServices,
  live: () => { readonly db: MachinesDb; readonly panel: MachinesPanel },
): void {
  const answer = async (
    machineId: string,
    machine: MachineRecord,
    canManage: boolean,
    readable: (projectId: string) => Promise<boolean>,
  ): Promise<DeviceInputSources> => {
    const sources: DeviceInputSource[] = [];
    for (const source of await sourcesOf(live().db, machineId))
      if (await readable(source.projectId)) sources.push(source);
    return { machineId, settable: machine.pairedVia === 'hub', canChange: canManage, sources };
  };
  routes.add(
    'getDeviceInputSources',
    { db: 'system', response: deviceInputSourcesSchema },
    async ({ path, ctx }): Promise<DeviceInputSources> => {
      const principal = signedIn(ctx);
      const actor = actorFor(principal);
      const { machine, canManage } = await live().panel.visibleMachine(path.machineId, actor);
      return answer(
        path.machineId,
        machine,
        canManage,
        async (projectId) => (await projectAccess(ctx.db, app, principal, projectId)) !== null,
      );
    },
  );
  routes.add(
    'setDeviceInputSource',
    { db: 'system', body: setDeviceInputSourceRequestSchema, response: deviceInputSourcesSchema },
    async ({ path, body, ctx }): Promise<DeviceInputSources> => {
      const principal = signedIn(ctx);
      const actor = actorFor(principal);
      const { machine, canManage } = await live().panel.visibleMachine(path.machineId, actor);
      if (!canManage) throw new HttpError('forbidden', 'Only the machine’s owner sets its sources.');
      if (machine.pairedVia !== 'hub')
        throw new HttpError('conflict', 'This machine keeps its own sources (set them on it with its CLI).');
      const access = await projectAccess(ctx.db, app, principal, path.projectId);
      if (access === null) throw new HttpError('not_found', 'The project does not exist.');
      if (!access.canChange) throw new HttpError('forbidden', 'Changing the project’s trees needs its work access.');
      const declared = await declaredInputs(ctx.db, access.project.id);
      const source = { root: body.root, paths: { ...body.paths } };
      const refusal = sourceRefusal(source, declared, platformOf(machine.os));
      if (refusal !== null) throw validation(refusal);
      const db = live().db;
      if (source.root === null && Object.keys(source.paths).length === 0) {
        await db
          .deleteFrom('machine_input_sources')
          .where('machine_id', '=', machine.id)
          .where('project_id', '=', access.project.id)
          .execute();
      } else {
        const values = {
          root: source.root,
          paths: JSON.stringify(source.paths),
          read_only: true,
          updated_by: principal.userId,
          updated_at: app.now(),
        };
        await db
          .insertInto('machine_input_sources')
          .values({ machine_id: machine.id, project_id: access.project.id, ...values })
          .onConflict((conflict) => conflict.columns(['machine_id', 'project_id']).doUpdateSet(values))
          .execute();
      }
      return answer(
        machine.id,
        machine,
        canManage,
        async (projectId) => (await projectAccess(ctx.db, app, principal, projectId)) !== null,
      );
    },
  );
}
