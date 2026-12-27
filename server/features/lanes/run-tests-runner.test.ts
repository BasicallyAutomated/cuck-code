/**
 * run_tests runs the tree's own runner (issues 2026-12-11 run-tests-change-runs-everything-bare and 2026-12-14
 * targeted-tests-vitest-initsuite-crash). A project that names no test command used to get
 * `node --test '**\/*.test.ts'` plus the selected files: the glob ran EVERY test file, under plain node, so a vitest
 * file crashed at describe() (`Cannot read properties of undefined (reading 'config')` in initSuite) and a file that
 * needs the package's tsx loader failed at its extensionless imports. Now a targeted run runs only the changed files'
 * tests, with the runner their package names (vitest from its config's folder, the package's own `node --import tsx
 * --test` script), on a snapshot with the source's install lent; a tree with nothing installed says the runner could
 * not start instead of counting failures.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionTestsPort } from './tool-ports.ts';

const run = promisify(execFile);
const TOKEN = randomBytes(24).toString('hex');
const REPO_MODULES = path.resolve(import.meta.dirname, '../../../node_modules');
const TSX = path.join(REPO_MODULES, '.pnpm/tsx@4.23.15/node_modules/tsx');

async function write(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
}

/** The folder of the project just made (the one repository under the projects root). */
async function projectDir(root: string): Promise<string> {
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.name === '.git') return entry.parentPath;
  }
  throw new Error('no project folder');
}

const git = (dir: string, ...args: string[]) =>
  run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: dir });

describe('run_tests on a project that names no test command', () => {
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-runner-tests-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function project(name: string, files: Readonly<Record<string, string>>): Promise<{ id: string; dir: string }> {
    const before = new Set(await readdir(root));
    const made = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name, source: { kind: 'empty' } },
    });
    const id = made.json<{ id: string }>().id;
    const fresh = (await readdir(root)).filter((entry) => !before.has(entry));
    const dir = await projectDir(path.join(root, fresh[0] ?? ''));
    await write(dir, { '.gitignore': 'node_modules\n', ...files });
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-qm', 'fixture');
    return { id, dir };
  }

  async function targetedRun(projectId: string) {
    const principal = await localPrincipal(t.built.services.db, new Date());
    const port = sessionTestsPort(t.built.services, principal, projectId);
    const started = await port.start('runner-session', { targeted: true });
    if (!started.ok) throw new Error(started.reason);
    for (;;) {
      const job = await port.get('runner-session', started.job.id);
      if (job !== null && !['queued', 'running'].includes(job.status)) return job;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('runs only the changed file’s vitest test, with vitest, never every file under plain node', async () => {
    const { id, dir } = await project('Vitest app', {
      'package.json': JSON.stringify({ name: 'v', type: 'module', private: true, devDependencies: { vitest: '5' } }),
      'vitest.config.ts': "import { defineConfig } from 'vitest/config';\nexport default defineConfig({});\n",
      'src/a.ts': 'export const a = (): number => 1;\n',
      'src/a.test.ts':
        "import { describe, expect, it } from 'vitest';\nimport { a } from './a.ts';\n" +
        "describe('a', () => {\n  it('is one', () => {\n    expect(a()).toBe(1);\n  });\n});\n",
      'src/b.test.ts':
        "import { describe, it } from 'vitest';\n" +
        "describe('b', () => {\n  it('is untouched', () => {\n    throw new Error('an untouched test ran');\n  });\n});\n",
    });
    await symlink(REPO_MODULES, path.join(dir, 'node_modules'), 'dir');
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = (): number => 2 - 1;\n');
    const job = await targetedRun(id);
    expect(job.output ?? '').not.toContain("reading 'config'");
    expect(job.files).toEqual(['src/a.test.ts']);
    expect(job.status).toBe('passed');
    expect(job.summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
  }, 120_000);

  it('runs a package’s own `node --import tsx --test` script on just the changed file', async () => {
    const { id, dir } = await project('Tsx app', {
      'package.json': JSON.stringify({ name: 'mono', private: true, scripts: { test: 'turbo test' } }),
      'apps/server/package.json': JSON.stringify({
        name: 'server',
        type: 'module',
        private: true,
        scripts: { test: 'node --import tsx --test "src/**/*.test.ts"' },
        devDependencies: { tsx: '4' },
      }),
      'apps/server/src/compare.ts': "import { one } from './one';\nexport const compare = (): number => one;\n",
      'apps/server/src/one.ts': 'export const one = 1;\n',
      'apps/server/src/compare.test.ts':
        "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n" +
        "import { compare } from './compare';\ntest('compares', () => {\n  assert.equal(compare(), 1);\n});\n",
      'apps/server/src/other.test.ts':
        "import { test } from 'node:test';\ntest('untouched', () => {\n  throw new Error('an untouched test ran');\n});\n",
    });
    await mkdir(path.join(dir, 'apps/server/node_modules'));
    await symlink(TSX, path.join(dir, 'apps/server/node_modules/tsx'), 'dir');
    await writeFile(path.join(dir, 'apps/server/src/one.ts'), 'export const one = 2 - 1;\n');
    const job = await targetedRun(id);
    expect(job.output ?? '').not.toContain('ERR_MODULE_NOT_FOUND');
    expect(job.files).toEqual(['apps/server/src/compare.test.ts']);
    expect(job.status).toBe('passed');
    expect(job.summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
  }, 120_000);

  it('says the runner could not start when the tree has nothing installed, never counts that as failures', async () => {
    const { id, dir } = await project('Bare app', {
      'package.json': JSON.stringify({
        name: 'bare',
        type: 'module',
        private: true,
        scripts: { test: 'node --test "src/**/*.test.ts"' },
        dependencies: { 'pdf-lib': '1' },
      }),
      'src/pdf.ts': "import { PDFDocument } from 'pdf-lib';\nexport const make = () => PDFDocument.create();\n",
      'src/pdf.test.ts':
        "import { test } from 'node:test';\nimport { make } from './pdf.ts';\ntest('makes', async () => {\n  await make();\n});\n",
    });
    await writeFile(
      path.join(dir, 'src/pdf.ts'),
      "import { PDFDocument } from 'pdf-lib';\nexport const make = () => PDFDocument.create();\n// changed\n",
    );
    const job = await targetedRun(id);
    expect(job.status).toBe('error');
    expect(job.summary).toBeNull();
    expect(job.output ?? '').toMatch(/could not start/i);
    expect(job.output ?? '').toMatch(/node_modules/);
  }, 120_000);
});
