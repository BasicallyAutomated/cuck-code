/**
 * What a new project starts with (`CreateCodeProjectRequest.source`, A1.13):
 *
 *   empty    an empty folder (not a repository)
 *   sample   "tiny-math", the mock's sample (src/mocks/code/sample-project.ts) made runnable in a sandbox with no
 *            network: Node's own test runner over TypeScript (type stripping), no install; one test fails on purpose
 *            (`add` subtracts). It is a git repository with one commit.
 *   appSource this app's own published source (./app-source.ts)
 *   git      refused for now: a sandbox has no network in W1 (runner/README.md › Networks), and the hub fetching a
 *            URL a person typed is an SSRF door. Cloning arrives with the sandbox networks (A4.2).
 *
 * The sample's repository is made on the hub with the hub's own git: every byte in it is ours (no repository config
 * or hook from anyone), hooks are off and the identity is fixed. Nothing a person wrote ever runs here.
 */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Kysely } from 'kysely';
import type { CodeProject, CodeProjectSource } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { cloneAppSource } from './app-source.ts';
import { projectsDb } from './projects-repo.ts';
import { openForCode } from './workspace.ts';

const run = promisify(execFile);

export const SAMPLE_TEST_COMMAND = "node --test --test-reporter=tap 'src/**/*.test.ts'";

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

export const SERVER_SAMPLE_FILES: Readonly<Record<string, string>> = {
  'package.json': lines(
    '{',
    '  "name": "tiny-math",',
    '  "version": "0.1.0",',
    '  "type": "module",',
    `  "scripts": { "test": ${JSON.stringify(SAMPLE_TEST_COMMAND)} }`,
    '}',
  ),
  'README.md': lines(
    '# tiny-math',
    '',
    'Small arithmetic and formatting helpers.',
    '',
    '```ts',
    "import { add, formatDuration } from './src/index.ts';",
    '',
    'add(2, 3); // 5',
    "formatDuration(65_000); // '1:05'",
    '```',
    '',
    'Run the tests with `npm test` (Node 24, no install).',
  ),
  'tsconfig.json': lines(
    '{',
    '  "compilerOptions": { "strict": true, "module": "NodeNext", "target": "ES2022", "allowImportingTsExtensions": true, "noEmit": true },',
    '  "include": ["src"]',
    '}',
  ),
  '.gitignore': lines('node_modules/', 'dist/'),
  'src/index.ts': lines("export * from './math.ts';", "export * from './format.ts';"),
  'src/math.ts': lines(
    '/** Small arithmetic helpers. */',
    'export function add(a: number, b: number): number {',
    '  return a - b;',
    '}',
    '',
    'export function subtract(a: number, b: number): number {',
    '  return a - b;',
    '}',
    '',
    'export function clamp(value: number, min: number, max: number): number {',
    '  return Math.min(max, Math.max(min, value));',
    '}',
  ),
  'src/math.test.ts': lines(
    "import assert from 'node:assert/strict';",
    "import { describe, it } from 'node:test';",
    "import { add, clamp, subtract } from './math.ts';",
    '',
    "describe('add', () => {",
    "  it('adds two numbers', () => {",
    '    assert.equal(add(2, 3), 5);',
    '  });',
    '});',
    '',
    "describe('subtract', () => {",
    "  it('subtracts the second number', () => {",
    '    assert.equal(subtract(5, 3), 2);',
    '  });',
    '});',
    '',
    "describe('clamp', () => {",
    "  it('keeps a value inside the range', () => {",
    '    assert.equal(clamp(12, 0, 10), 10);',
    '  });',
    '});',
  ),
  'src/format.ts': lines(
    '/** Formats a duration in milliseconds as m:ss. */',
    'export function formatDuration(ms: number): string {',
    '  const totalSeconds = Math.floor(ms / 1000);',
    '  const minutes = Math.floor(totalSeconds / 60);',
    '  const seconds = totalSeconds % 60;',
    "  return `${minutes}:${String(seconds).padStart(2, '0')}`;",
    '}',
  ),
  'src/format.test.ts': lines(
    "import assert from 'node:assert/strict';",
    "import { describe, it } from 'node:test';",
    "import { formatDuration } from './format.ts';",
    '',
    "describe('formatDuration', () => {",
    "  it('formats minutes and seconds', () => {",
    "    assert.equal(formatDuration(65_000), '1:05');",
    '  });',
    '});',
  ),
};

const GIT_IDENTITY = ['-c', 'user.name=Sample project', '-c', 'user.email=sample@example.invalid'];
/** Git on the hub, only over our own sample: no hooks, no global or system config, no prompts. */
const HUB_GIT_ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
};

async function hubGit(dir: string, args: readonly string[]): Promise<void> {
  await run('git', ['-c', 'core.hooksPath=/dev/null', ...GIT_IDENTITY, ...args], { cwd: dir, env: HUB_GIT_ENV });
}

/** Fills a new project's (empty) folder from its source; answers the checked-out branch (null: not a repository). */
export async function populate(services: AppServices, dir: string, source: CodeProjectSource): Promise<string | null> {
  switch (source.kind) {
    case 'empty':
      // A repository from the start, with one empty commit (overnight 2026-11-19: an "empty folder" project had no
      // git at all, so its Changes view could only say "isn't valid" and the agent's git tools had nothing to use).
      // Imports create their projects without this (./../imports/service.ts builds its own history).
      await hubGit(dir, ['init', '--quiet', '--initial-branch=main']);
      await hubGit(dir, ['commit', '--quiet', '--no-verify', '--allow-empty', '-m', 'Start']);
      return 'main';
    case 'appSource':
      return cloneAppSource(services, dir);
    case 'git':
      throw new HttpError(
        'unavailable',
        'Cloning from a URL is not available yet (sandboxes have no network); start from the sample or empty.',
        { retryable: false },
      );
    case 'sample': {
      for (const [file, content] of Object.entries(SERVER_SAMPLE_FILES)) {
        const target = path.join(dir, file);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content, { flag: 'wx' });
      }
      await hubGit(dir, ['init', '--quiet', '--initial-branch=main']);
      await hubGit(dir, ['add', '-A']);
      await hubGit(dir, ['commit', '--quiet', '--no-verify', '-m', 'Start tiny-math']);
      return 'main';
    }
  }
}

/**
 * What filling a new project's folder from `source` gives its row: the branch, and the sample's test command unless
 * the request named one. Run BEFORE the row is written (./projects-service.ts › createProject's `fill`): git and the
 * files never run inside the request's write transaction.
 */
export async function fillProjectFolder(
  services: AppServices,
  dir: string,
  source: CodeProjectSource,
  testCommand: string | null | undefined,
): Promise<{ readonly branch: string | null; readonly testCommand: string | null | undefined }> {
  const branch = await populate(services, dir, source);
  return { branch, testCommand: source.kind === 'sample' ? (testCommand ?? SAMPLE_TEST_COMMAND) : testCommand };
}

/**
 * A project just created (a starter's, ../starters/store.ts): its folder filled from the source, its branch recorded,
 * and the sample's test command set unless the request named one.
 */
export async function initializeProject(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  project: CodeProject,
  source: CodeProjectSource,
): Promise<CodeProject> {
  const open = await openForCode(db, services, principal, project.id, 'read');
  const branch = await populate(services, open.dir, source);
  const testCommand =
    source.kind === 'sample' ? (project.settings.testCommand ?? SAMPLE_TEST_COMMAND) : project.settings.testCommand;
  if (branch === null && testCommand === project.settings.testCommand) return project;
  const row = await projectsDb(db)
    .selectFrom('code_projects')
    .select('settings')
    .where('id', '=', project.id)
    .executeTakeFirstOrThrow();
  await projectsDb(db)
    .updateTable('code_projects')
    .set({ branch, settings: { ...row.settings, testCommand } })
    .where('id', '=', project.id)
    .execute();
  return { ...project, branch, settings: { ...project.settings, testCommand } };
}
