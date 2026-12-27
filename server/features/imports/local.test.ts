/**
 * verify-project-import, the local-mode legs (A2d.1; `cuck --server local import`). Each `check:` is one claim against
 * the real local stack: the CLI's SQLite store (`local.db`), the real walk, copy, secret scan and git, and the real
 * encrypted file vault. scripts/verify/project-import.ts makes a mutant of this folder's source for each and expects
 * the check to fail. (The command line over the same pipeline is packages/cli/test/local-import.test.ts.)
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localImportStore } from '../../../packages/cli/src/local/import-store.ts';
import { LocalStore } from '../../../packages/cli/src/local/store.ts';
import { FileVault } from '../../core/secrets/index.ts';
import { LOCAL_IMPORT_BUDGET, runLocalImport, secretRef, type LocalImportOptions } from './local.ts';
import { ImportRefusal } from './refusal.ts';

const run = promisify(execFile);
const DATA_FOLDER = '.cuck';
const PLANTED_TOKEN = ['gh', 'p_', 'Lq7', 'x'.repeat(30), 'W2e9'].join('');
const PLANTED_ENV = ['planted', 'local', 'value', '4d1a'].join('-');
const SOURCE_FILES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify({ name: 'legacy', scripts: { test: 'vitest run', build: 'vite build' } }, null, 2)}\n`,
  'src/main.ts': 'export const answer = 42;\n',
  'src/config.ts': `export const releaseToken = '${PLANTED_TOKEN}';\nexport const region = 'eu';\n`,
  'config/.env': `STRIPE_KEY=${PLANTED_ENV}\n`,
  '.gitignore': 'dist/\n',
  'dist/bundle.js': 'built();\n',
  'node_modules/dep/index.js': 'module.exports = {};\n',
  'CLAUDE.md': '# Legacy\n\nUse pnpm.\n',
};

describe('verify-project-import: local mode (SQLite)', () => {
  let work: string;
  let source: string;
  let state: string;
  let store: LocalStore;
  let vault: FileVault;
  let options: LocalImportOptions;

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'local-import-')));
    source = path.join(work, 'legacy');
    state = path.join(work, 'state');
    for (const [file, text] of Object.entries(SOURCE_FILES)) {
      await mkdir(path.dirname(path.join(source, file)), { recursive: true });
      await writeFile(path.join(source, file), text);
    }
    // A link inside the folder: never followed, never copied.
    await symlink('src/main.ts', path.join(source, 'main-link.ts'));
    store = LocalStore.open(path.join(state, 'local.db'), randomUUID);
    vault = new FileVault({ dir: path.join(state, 'vault') });
    options = {
      store: localImportStore(store),
      vault,
      projectsDir: path.join(state, 'projects'),
      dataFolder: DATA_FOLDER,
      budget: LOCAL_IMPORT_BUDGET,
      newId: randomUUID,
      person: null,
    };
  });

  afterAll(async () => {
    store.close();
    await rm(work, { recursive: true, force: true });
  });

  const git = async (dir: string, args: readonly string[]) =>
    (await run('git', ['-C', dir, ...args], { env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' } })).stdout;

  async function filesUnder(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
      .filter((file) => !file.startsWith('.git/'))
      .sort();
  }

  const row = (id: string) =>
    store.db.prepare('select * from local_imports where id = ?').get(id) as Record<string, unknown> | undefined;

  it('check: local-import — a folder is imported into local.db: copied under the ignore lists, one "Imported" commit, an inventory', async () => {
    const outcome = await runLocalImport(options, { name: 'legacy', folder: source });
    expect(outcome.row.phase).toBe('done');
    // The copy: the ignore lists and the link are honoured, and the planted .env left the tree (moved, below).
    expect(await filesUnder(outcome.dir)).toEqual([
      '.gitignore',
      'CLAUDE.md',
      'package.json',
      'src/config.ts',
      'src/main.ts',
    ]);
    expect(outcome.row.ignored).toBeGreaterThanOrEqual(2);
    // The records are in local.db: the project, and the import's row with its inventory.
    expect(store.getProject(outcome.projectId)?.name).toBe('legacy');
    const saved = row(outcome.row.id);
    expect(saved).toMatchObject({ project_id: outcome.projectId, phase: 'done', history: 'imported' });
    const inventory = JSON.parse(String(saved?.['inventory'])) as {
      languages: { name: string }[];
      commands: unknown[];
    };
    expect(inventory.languages.map((language) => language.name)).toContain('TypeScript');
    expect(inventory.commands.length).toBeGreaterThan(0);
    // History: exactly one commit holding what landed, with nothing left over.
    const log = (await git(outcome.dir, ['log', '--format=%s'])).trim().split('\n');
    expect(log).toEqual(['chore(import): Imported']);
    expect((await git(outcome.dir, ['status', '--porcelain'])).trim()).toBe('');
    // The source is read, never written: it still holds its .env and its link.
    expect((await stat(path.join(source, 'config/.env'))).isFile()).toBe(true);
    expect(await readFile(path.join(source, 'src/config.ts'), 'utf8')).toContain(PLANTED_TOKEN);
  });

  it('check: local-secrets — a planted secret moves into the vault and never reaches a file, a record or a commit', async () => {
    const outcome = await runLocalImport(options, { name: 'planted', folder: source });
    const names = (outcome.row.secrets ?? []).map((finding) => [finding.name, finding.status, finding.action]);
    expect(names).toEqual([
      ['STRIPE_KEY', 'stored', 'removed'],
      ['RELEASE_TOKEN', 'stored', 'redacted'],
    ]);
    // The files: the value is its marker, the .env is gone, and the commit holds no value.
    const config = await readFile(path.join(outcome.dir, 'src/config.ts'), 'utf8');
    expect(config).toContain('[secret:RELEASE_TOKEN]');
    for (const value of [PLANTED_TOKEN, PLANTED_ENV]) {
      for (const file of await filesUnder(outcome.dir)) {
        expect(await readFile(path.join(outcome.dir, file), 'utf8'), file).not.toContain(value);
      }
      expect(await git(outcome.dir, ['log', '-p', '--all'])).not.toContain(value);
      // local.db (and its write-ahead log) hold the findings, never a value.
      for (const suffix of ['', '-wal']) {
        const bytes = await readFile(path.join(state, `local.db${suffix}`)).catch(() => Buffer.alloc(0));
        expect(bytes.includes(Buffer.from(value)), `local.db${suffix}`).toBe(false);
      }
      expect(JSON.stringify(outcome.row)).not.toContain(value);
    }
    // Moved, not dropped: the vault answers both; its file holds ciphertext only.
    expect((await vault.get(secretRef(outcome.projectId, 'RELEASE_TOKEN')))?.reveal()).toBe(PLANTED_TOKEN);
    expect((await vault.get(secretRef(outcome.projectId, 'STRIPE_KEY')))?.reveal()).toBe(PLANTED_ENV);
    for (const file of await filesUnder(path.join(state, 'vault'))) {
      const bytes = await readFile(path.join(state, 'vault', file));
      for (const value of [PLANTED_TOKEN, PLANTED_ENV]) expect(bytes.includes(Buffer.from(value)), file).toBe(false);
    }
  });

  it('check: local-refused — a refused source leaves no project, no copy and no secret behind', async () => {
    const before = (store.db.prepare('select count(*) as n from local_projects').get() as { n: number }).n;
    const attempts: [string, Partial<LocalImportOptions>, string][] = [
      [path.join(work, 'missing'), {}, 'source_refused'],
      [path.join(state, 'projects'), {}, 'source_refused'],
      [source, { budget: { ...LOCAL_IMPORT_BUDGET, maxFiles: 2 } }, 'over_budget'],
    ];
    await mkdir(path.join(state, 'projects'), { recursive: true });
    for (const [folder, patch, code] of attempts) {
      const failed = await runLocalImport({ ...options, ...patch }, { name: 'refused', folder }).catch(
        (e: unknown) => e,
      );
      expect(failed).toBeInstanceOf(ImportRefusal);
      expect((failed as ImportRefusal).code).toBe(code);
    }
    expect((store.db.prepare('select count(*) as n from local_projects').get() as { n: number }).n).toBe(before);
    const failedRows = store.db.prepare("select error_code from local_imports where phase = 'failed'").all();
    expect(failedRows.map((entry) => entry['error_code'])).toEqual(['source_refused', 'source_refused', 'over_budget']);
    // Every project folder on disk belongs to a project row.
    const kept = new Set(
      (store.db.prepare('select id from local_projects').all() as { id: string }[]).map((entry) => entry.id),
    );
    for (const folder of await readdir(path.join(state, 'projects'))) expect(kept.has(folder), folder).toBe(true);
  });
});
