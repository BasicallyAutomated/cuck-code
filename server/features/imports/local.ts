/**
 * The import job in local mode (A2d.1; `cuck --server local import <folder>`): the same pipeline as the server's, over
 * a folder on this machine, with no server around it. One process, one person, no queue: the steps run in order and
 * each records its phase on the import's row first (./local-schema.ts), so the row always says how far it got.
 *
 *   fetching   the source folder is resolved (a real folder, never the projects' own storage or a folder that holds it)
 *   staging    the walk and the copy (./stage.ts: `.gitignore` and the default list, links never followed, the budget)
 *   secrets    the scan (./secrets.ts) FIRST after the copy: each value goes to the vault, then the file is rewritten
 *              (a marker in place) or removed, so nothing after it (the commit, the inventory, any model) holds one
 *   history    the one "Imported" commit for a folder with no `.git` (./history.ts); an existing `.git` is kept whole
 *   inventory  ./inventory.ts, no AI
 *
 * The analysis subagents and the report are the server's (they need its model port and its project memory): a local
 * import ends at the inventory, and says so. A refused source or a fault leaves nothing behind: the copy is removed
 * and the project row dropped, as the server drops its empty project.
 *
 * The vault is the local one (the OS keychain, or the encrypted file; server/core/secrets/local-vault.ts). A value is
 * put there under `project/<project id>/secret/<NAME>` and appears nowhere else: not in the files, not in the row, not
 * in the findings, not in a log.
 */
import { mkdir, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  CodeImportBudget,
  CodeImportHistory,
  CodeImportInventory,
  CodeImportPhase,
  CodeImportSecretFinding,
} from '../../../src/api/contract/index.ts';
import { Secret, type CredentialVault } from '../../core/secrets/index.ts';
import type { Person } from '../git/trailers.ts';
import { importedCommit } from './history.ts';
import { buildInventory } from './inventory.ts';
import { ImportRefusal } from './refusal.ts';
import { applyEdits, findingsOf, scanProject } from './secrets.ts';
import { copyPlan, planTree } from './stage.ts';

/** The phases a local import passes (a subset of the server's). */
export type LocalPhase = Extract<
  CodeImportPhase,
  'fetching' | 'staging' | 'secrets' | 'history' | 'inventory' | 'done' | 'failed'
>;

export interface LocalImportRow {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly sourceLabel: string;
  readonly phase: LocalPhase;
  readonly filesDone: number;
  readonly filesTotal: number | null;
  readonly bytesDone: number;
  readonly bytesTotal: number | null;
  readonly ignored: number;
  readonly history: CodeImportHistory | null;
  readonly historyNote: string | null;
  readonly inventory: CodeImportInventory | null;
  readonly secrets: readonly CodeImportSecretFinding[] | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

/** What the job needs of the CLI's store (packages/cli/src/local/store.ts implements it). */
export interface LocalImportStore {
  /** A project row for the import, and its id (the folder under the projects directory is named by it). */
  createProject(name: string): { readonly id: string };
  dropProject(id: string): void;
  /** Writes the import's row (insert, or replace by id). */
  saveImport(row: LocalImportRow): void;
}

export interface LocalImportOptions {
  readonly store: LocalImportStore;
  readonly vault: CredentialVault;
  /** Where the projects' files live (`<state>/projects`); one folder per project id. */
  readonly projectsDir: string;
  /** The brand's data folder name (`.cuck`): never scanned, never walked. */
  readonly dataFolder: string;
  readonly budget: CodeImportBudget;
  readonly newId: () => string;
  readonly person: Person | null;
  readonly signal?: AbortSignal;
}

export const LOCAL_IMPORT_BUDGET: CodeImportBudget = {
  maxFiles: 200_000,
  maxBytes: 8 * 1024 ** 3,
  deadlineSeconds: 3600,
};

const within = (parent: string, child: string): boolean => child === parent || child.startsWith(parent + path.sep);

/** The vault reference a project's secret is stored under. */
export const secretRef = (projectId: string, name: string): string => `project/${projectId}/secret/${name}`;

/** The real folder `requested` names, or `source_refused`. */
export async function resolveLocalSource(requested: string, projectsDir: string): Promise<string> {
  if (requested === '' || requested.includes('\0'))
    throw new ImportRefusal('source_refused', 'Name the folder to import.');
  let real: string;
  try {
    real = await realpath(path.resolve(requested));
  } catch {
    throw new ImportRefusal('source_refused', 'That folder does not exist.');
  }
  if (!(await stat(real)).isDirectory()) throw new ImportRefusal('source_refused', 'That path is not a folder.');
  const own = await realpath(projectsDir).catch(() => path.resolve(projectsDir));
  if (within(own, real) || within(real, own))
    throw new ImportRefusal('source_refused', 'That folder holds, or is inside, the imported projects.');
  return real;
}

export interface LocalImportOutcome {
  readonly projectId: string;
  readonly dir: string;
  readonly row: LocalImportRow;
}

/** Runs one local import to `done`; a refusal or a fault drops what it made and throws (the row says `failed`). */
export async function runLocalImport(
  options: LocalImportOptions,
  request: { readonly name: string; readonly folder: string },
): Promise<LocalImportOutcome> {
  const { store, vault, signal } = options;
  const project = store.createProject(request.name);
  const dir = path.join(options.projectsDir, project.id);
  let row: LocalImportRow = {
    id: options.newId(),
    projectId: project.id,
    name: request.name,
    sourceLabel: request.folder.slice(0, 500),
    phase: 'fetching',
    filesDone: 0,
    filesTotal: null,
    bytesDone: 0,
    bytesTotal: null,
    ignored: 0,
    history: null,
    historyNote: null,
    inventory: null,
    secrets: null,
    errorCode: null,
    errorMessage: null,
  };
  const set = (patch: Partial<LocalImportRow>): void => {
    row = { ...row, ...patch };
    store.saveImport(row);
  };
  store.saveImport(row);
  const putRefs: string[] = [];
  try {
    const source = await resolveLocalSource(request.folder, options.projectsDir);
    signal?.throwIfAborted();
    const plan = await planTree(source, options.budget);
    set({ phase: 'staging', filesTotal: plan.files.length, bytesTotal: plan.bytes, ignored: plan.ignored });
    await mkdir(dir, { recursive: true, mode: 0o700 });
    let saved = 0;
    await copyPlan(
      source,
      dir,
      plan,
      (files, bytes) => {
        // The store syncs to disk on every write: progress is saved at most four times a second (and at the end).
        if (Date.now() - saved < 250 && files < plan.files.length) return;
        saved = Date.now();
        set({ filesDone: files, bytesDone: bytes });
      },
      signal,
    );
    // The secret scan first: a value goes into the vault, then leaves the tree. A vault that refuses stops the import
    // before any file is rewritten, so nothing is half-moved (the copy is removed below).
    set({ phase: 'secrets', history: plan.hasGit ? 'kept' : 'pending' });
    const scan = await scanProject(dir, options.dataFolder, signal);
    const stored = new Set<string>();
    const existing: { name: string; reason: 'exists' }[] = [];
    for (const secret of scan.secrets) {
      if (stored.has(secret.name) || existing.some((entry) => entry.name === secret.name)) continue;
      const ref = secretRef(project.id, secret.name);
      if (await vault.has(ref)) existing.push({ name: secret.name, reason: 'exists' });
      else {
        await vault.put(ref, new Secret(secret.value));
        putRefs.push(ref);
        stored.add(secret.name);
      }
    }
    await applyEdits(dir, scan.edits);
    set({ secrets: findingsOf(scan.secrets, { imported: [...stored], skipped: existing }) });
    set({ phase: 'history' });
    if (!plan.hasGit) {
      const outcome = await importedCommit(dir, row.id, options.person, options.dataFolder);
      set({ history: outcome.history, historyNote: outcome.note });
    }
    set({ phase: 'inventory' });
    set({ inventory: await buildInventory(dir), phase: 'done' });
    return { projectId: project.id, dir, row };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    // A project that does not exist keeps no secrets: what this run put in the vault goes with it.
    for (const ref of putRefs) await vault.delete(ref).catch(() => undefined);
    store.dropProject(project.id);
    if (error instanceof ImportRefusal) set({ phase: 'failed', errorCode: error.code, errorMessage: error.message });
    else set({ phase: 'failed', errorCode: 'failed', errorMessage: 'The project could not be imported.' });
    throw error;
  }
}
