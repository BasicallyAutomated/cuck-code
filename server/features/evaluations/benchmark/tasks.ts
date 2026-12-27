/**
 * The head-to-head benchmark's tasks (A4b.10; DESIGN § Beating OpenCode › New items 1): small coding tasks, each with
 * TESTS AS THE JUDGE. Two sources:
 *
 *  - `public`: the standard evaluation suite (../suite.ts), the same five tasks the model evaluations run;
 *  - `project`: tasks drawn from a person's own projects, one folder each (`loadProjectTasks`):
 *
 *        <root>/<task-id>/task.json   {"kind", "title", "request", "writable": [...], "command"}
 *        <root>/<task-id>/files/…     the starting tree
 *        <root>/<task-id>/judge/…     the tests that judge it (written over the tree AFTER the harness ran)
 *
 * The judge is never in the tree the harness sees, and every starting file the task does not let it write is put
 * back before the judge runs, so no harness can pass by editing the tests.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { checkCommand, STANDARD_SUITE, type EvalSuite } from '../suite.ts';

export type BenchSource = 'public' | 'project';

export interface BenchTask {
  readonly id: string;
  readonly source: BenchSource;
  /** The runtime's task kind (feature, tests, mechanical, automation…). */
  readonly kind: string;
  readonly title: string;
  readonly request: string;
  /** The starting tree (root-relative path → content). */
  readonly files: Readonly<Record<string, string>>;
  /** The paths the task asks to change; every other starting file is restored before judging. */
  readonly writable: readonly string[];
  /** The judge's files (root-relative path → content), written last. */
  readonly judge: Readonly<Record<string, string>>;
  /** The judge's command (TAP or JUnit output, so the executor reads the counts). */
  readonly command: string;
}

/** The standard suite as benchmark tasks (the public set). */
export function publicTasks(suite: EvalSuite = STANDARD_SUITE): readonly BenchTask[] {
  return suite.tasks.map((task) => ({
    id: task.id,
    source: 'public',
    kind: task.kind,
    title: task.title,
    request: task.request,
    files: task.files,
    writable: task.writable,
    judge: { [task.checkPath]: task.check },
    command: checkCommand(task),
  }));
}

/** What a harness is told (the same words for every harness). */
export function promptOf(task: BenchTask): string {
  return (
    `${task.request}\n\nChange only: ${task.writable.join(', ')}. ` +
    'Work in this folder with your own tools, then stop. Do not run anything that needs the network.'
  );
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_FILES = 200;
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

async function readTree(dir: string, base = dir, out: Record<string, string> = {}): Promise<Record<string, string>> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      await readTree(full, base, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (Object.keys(out).length >= MAX_FILES) throw new Error(`more than ${String(MAX_FILES)} files in ${base}`);
    if ((await stat(full)).size > MAX_FILE_BYTES) throw new Error(`${entry.name} is over 256 KB`);
    out[path.relative(base, full).split(path.sep).join('/')] = await readFile(full, 'utf8');
  }
  return out;
}

const strings = (value: unknown): readonly string[] | null =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '')
    ? (value as string[])
    : null;

/** One task folder, or the reason it is not a task. */
export async function loadProjectTask(dir: string): Promise<BenchTask | { readonly problem: string }> {
  const id = path.basename(dir);
  if (!ID.test(id)) return { problem: `${id}: a task folder is named with lower-case letters, digits and dashes` };
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path.join(dir, 'task.json'), 'utf8'));
  } catch {
    return { problem: `${id}: task.json is missing or not JSON` };
  }
  const spec = (typeof raw === 'object' && raw !== null ? raw : {}) as Readonly<Record<string, unknown>>;
  const { kind, title, request, command } = spec;
  const writable = strings(spec['writable']);
  if (typeof request !== 'string' || request === '') return { problem: `${id}: task.json has no request` };
  if (typeof command !== 'string' || command === '') return { problem: `${id}: task.json has no judge command` };
  if (writable === null) return { problem: `${id}: task.json names no writable path` };
  let files: Record<string, string>;
  let judge: Record<string, string>;
  try {
    files = await readTree(path.join(dir, 'files'));
    judge = await readTree(path.join(dir, 'judge'));
  } catch (error) {
    return { problem: `${id}: ${error instanceof Error ? error.message : 'unreadable'}` };
  }
  if (Object.keys(judge).length === 0) return { problem: `${id}: judge/ holds no test` };
  return {
    id,
    source: 'project',
    kind: typeof kind === 'string' && kind !== '' ? kind : 'feature',
    title: typeof title === 'string' && title !== '' ? title : id,
    request,
    files,
    writable,
    judge,
    command,
  };
}

/** Every task folder under `root` (sorted by id), and the folders that are not tasks, with why. */
export async function loadProjectTasks(
  root: string,
): Promise<{ readonly tasks: readonly BenchTask[]; readonly problems: readonly string[] }> {
  const tasks: BenchTask[] = [];
  const problems: string[] = [];
  const entries = (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const loaded = await loadProjectTask(path.join(root, entry.name));
    if ('problem' in loaded) problems.push(loaded.problem);
    else tasks.push(loaded);
  }
  return { tasks, problems };
}
