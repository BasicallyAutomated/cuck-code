/**
 * This device's local-input sources (devices D7) and `{command} tree inputs`:
 *
 *   {command} tree inputs list
 *   {command} tree inputs set <project-id> <source-folder> [--input <path>]
 *   {command} tree inputs unset <project-id> [--input <path>]
 *
 * A project declares the gitignored paths its working trees need (`RawAssets/`, a large folder of original assets);
 * each DEVICE says where it keeps them: one folder holding them at their declared places (the person's original
 * checkout), and/or one folder per declared path (`--input`). The setting lives on this device only
 * (`<config dir>/worker/tree-inputs.json`, mode 0600): the hub learns only WHETHER a project has one here
 * (`tree.inventory`'s `inputSources`), never the folder. A new tree on this device then gets each input linked (or
 * copied) from it by the shared linker (packages/tool-host/src/node/tree-inputs.ts):
 *
 *   linkInputsIntoDeviceTree   called by the worker's `tree.create` handler (./trees.ts)
 *   missingInputsOfTree        a tree's `missingInputs` for `tree.inventory`
 *   inputSourcesReport         the inventory's `inputSources`
 *
 * The hub is a device too: its own trees read the same file of the account the engine runs as
 * (server/features/machines/worktree-inputs.ts).
 */
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  isSafeInputPath,
  linkTreeInputs,
  missingTreeInputs,
  type TreeInputMode,
  type TreeInputSource,
  type TreeInputsOutcome,
} from '../../../tool-host/src/node/tree-inputs.ts';
import { say } from '../copy.ts';
import { EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';

/** The file (in the worker's own 0700 folder, beside its identity). */
export const TREE_INPUTS_FILE = 'tree-inputs.json';

interface StoredProject {
  readonly root: string | null;
  readonly paths: Readonly<Record<string, string>>;
}

export interface StoredTreeInputs {
  readonly version: 1;
  readonly projects: Readonly<Record<string, StoredProject>>;
}

const EMPTY: StoredTreeInputs = { version: 1, projects: {} };
const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The worker's folder under the CLI's config folder (the same one `worker pair` keeps its identity in). */
export const workerDirOf = (env: Readonly<Record<string, string | undefined>>): string =>
  path.join(cliPaths(env).configDir, 'worker');

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the file; a missing or unreadable one is an empty setting (a device with no sources). */
export async function loadTreeInputs(dir: string): Promise<StoredTreeInputs> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path.join(dir, TREE_INPUTS_FILE), 'utf8'));
  } catch {
    return EMPTY;
  }
  if (!isRecord(parsed) || !isRecord(parsed['projects'])) return EMPTY;
  const projects: Record<string, StoredProject> = {};
  for (const [id, value] of Object.entries(parsed['projects'])) {
    if (!isRecord(value)) continue;
    const root = typeof value['root'] === 'string' ? value['root'] : null;
    const paths: Record<string, string> = {};
    if (isRecord(value['paths'])) {
      for (const [input, source] of Object.entries(value['paths'])) {
        if (typeof source === 'string' && isSafeInputPath(input)) paths[input] = source;
      }
    }
    projects[id] = { root, paths };
  }
  return { version: 1, projects };
}

async function saveTreeInputs(dir: string, stored: StoredTreeInputs): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, TREE_INPUTS_FILE);
  const temp = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temp, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, file);
  await chmod(file, 0o600).catch(() => undefined);
}

/** One project's source on this device, or null when none is set. */
export function sourceOf(stored: StoredTreeInputs, projectId: string): TreeInputSource | null {
  const project = stored.projects[projectId];
  if (project === undefined) return null;
  return { root: project.root, paths: project.paths };
}

/** What `tree.inventory` says about sources: which projects have one here (the folders never leave the device). */
export function inputSourcesReport(stored: StoredTreeInputs): Readonly<Record<string, boolean>> {
  return Object.fromEntries(
    Object.entries(stored.projects).map(([id, project]) => [
      id,
      project.root !== null || Object.keys(project.paths).length > 0,
    ]),
  );
}

/** Provides a new device tree's declared inputs from this device's source for the project (never throws for a gap). */
export async function linkInputsIntoDeviceTree(input: {
  readonly workerDir: string;
  readonly projectId: string;
  readonly treeDir: string;
  readonly orders: readonly { readonly path: string; readonly mode: TreeInputMode }[];
}): Promise<TreeInputsOutcome> {
  const source = sourceOf(await loadTreeInputs(input.workerDir), input.projectId);
  const linked: string[] = [];
  const missing: string[] = [];
  // One call per mode (an order names its own; in practice all share one).
  for (const mode of ['link', 'copy'] as const) {
    const paths = input.orders.filter((order) => order.mode === mode).map((order) => order.path);
    if (paths.length === 0) continue;
    const outcome = await linkTreeInputs({ treeDir: input.treeDir, inputs: paths, source, mode });
    linked.push(...outcome.linked);
    missing.push(...outcome.missing);
  }
  return { linked, missing };
}

/** A tree's declared inputs it lacks now (`TreeReport.missingInputs`). */
export const missingInputsOfTree = (treeDir: string, declared: readonly string[]): Promise<readonly string[]> =>
  missingTreeInputs(treeDir, declared);

export interface TreeInputsIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

/** `{command} tree inputs …` (argv after `tree inputs`). */
export async function treeInputsMain(argv: readonly string[], io: TreeInputsIo): Promise<ExitCode> {
  const out = (line: string): void => void io.stdout.write(`${line}\n`);
  const err = (line: string): void => void io.stderr.write(`${line}\n`);
  if (argv.includes('--help') || argv.includes('-h')) {
    out(say('treeInputs.usage'));
    return EXIT.ok;
  }
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    err(`${error instanceof Error ? error.message : String(error)}\n${say('treeInputs.usage')}`);
    return EXIT.usage;
  }
  const [action, project, source, ...extra] = parsed.positionals;
  const input = parsed.values.input;
  const dir = workerDirOf(io.env);
  const stored = await loadTreeInputs(dir);
  if (action === 'list' && project === undefined) {
    const entries = Object.entries(stored.projects);
    if (entries.length === 0) out(say('treeInputs.none'));
    for (const [id, entry] of entries) {
      out(
        entry.root === null
          ? say('treeInputs.projectNoRoot', { project: id })
          : say('treeInputs.project', { project: id, root: entry.root }),
      );
      for (const [declared, from] of Object.entries(entry.paths))
        out(say('treeInputs.input', { input: declared, source: from }));
    }
    return EXIT.ok;
  }
  if ((action !== 'set' && action !== 'unset') || project === undefined || extra.length > 0) {
    err(say('treeInputs.usage'));
    return EXIT.usage;
  }
  if (!PROJECT_ID.test(project)) {
    err(say('treeInputs.badProject', { project }));
    return EXIT.usage;
  }
  if (input !== undefined && !isSafeInputPath(input)) {
    err(say('treeInputs.badInput', { input }));
    return EXIT.usage;
  }
  const current = stored.projects[project] ?? { root: null, paths: {} };
  if (action === 'set') {
    if (source === undefined) {
      err(say('treeInputs.usage'));
      return EXIT.usage;
    }
    const absolute = path.resolve(io.cwd ?? process.cwd(), source);
    if (
      !(await stat(absolute).then(
        () => true,
        () => false,
      ))
    ) {
      err(say('treeInputs.notFolder', { source: absolute }));
      return EXIT.failed;
    }
    const next: StoredProject =
      input === undefined
        ? { ...current, root: absolute }
        : { ...current, paths: { ...current.paths, [input]: absolute } };
    await saveTreeInputs(dir, { version: 1, projects: { ...stored.projects, [project]: next } });
    out(
      input === undefined
        ? say('treeInputs.set', { project, source: absolute })
        : say('treeInputs.setInput', { project, input, source: absolute }),
    );
    return EXIT.ok;
  }
  if (source !== undefined) {
    err(say('treeInputs.usage'));
    return EXIT.usage;
  }
  const others = Object.fromEntries(Object.entries(stored.projects).filter(([id]) => id !== project));
  const projects: Record<string, StoredProject> =
    input === undefined
      ? others
      : {
          ...others,
          [project]: {
            ...current,
            paths: Object.fromEntries(Object.entries(current.paths).filter(([key]) => key !== input)),
          },
        };
  await saveTreeInputs(dir, { version: 1, projects });
  out(input === undefined ? say('treeInputs.unset', { project }) : say('treeInputs.unsetInput', { project, input }));
  return EXIT.ok;
}

function parse(argv: readonly string[]) {
  return parseArgs({ args: [...argv], allowPositionals: true, options: { input: { type: 'string' } } });
}
