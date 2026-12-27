/**
 * verify-co-editing's world (A4g.9): a real git repository holding a small TypeScript project (a pricing module with
 * its tests, and an unrelated module with its own), on a feature branch; the real git service over it; the real
 * snapshot checks (this repository's `tsc` and `node --test`); the co-editing service on a clock the check moves; and
 * three scripted agents, each with the agent's co-edit tools (the real tool port) and its own Node tool host wrapped
 * in the write guard. Every seam a mutant swaps is an option (./verify-co-editing.ts).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CoEditPort } from '@cuckcode/agent-runtime/tools';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { snapshotChecks, type CoEditCheckPort } from './checks.ts';
import { guardToolHost, type SharedPathCheck } from './guard.ts';
import { localDisk } from './ports.ts';
import { CoEditService, type CoEditServiceOptions } from './service.ts';
import { coEditToolPort } from './tool-port.ts';

export const PROJECT = 'project-co-edit';
export const FEATURE = 'feature-pricing';
export const FILE = 'src/pricing.ts';
const DATA = '.data';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const TSC = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

export const PRICING = [
  'export function base(price: number): number {',
  '  return price;',
  '}',
  '',
  'export function discount(price: number): number {',
  '  const rate = 0.9;',
  '  return price * rate;',
  '}',
  '',
  'export function tax(price: number): number {',
  '  const rate = 1.1;',
  '  return Math.round(price * rate * 100) / 100;',
  '}',
  '',
].join('\n');

export const TAX_FUNCTION = PRICING.slice(PRICING.indexOf('export function tax'));

const FILES: Readonly<Record<string, string>> = {
  'package.json': '{ "type": "module", "private": true }\n',
  'tsconfig.json': `${JSON.stringify(
    {
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        allowImportingTsExtensions: true,
        types: [],
      },
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
    },
    null,
    2,
  )}\n`,
  [FILE]: PRICING,
  'src/pricing.test.ts': [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { base, discount, tax } from './pricing.ts';",
    "test('base', () => { assert.equal(base(10), 10); });",
    "test('discount', () => { assert.equal(discount(10), 9); });",
    "test('tax', () => { assert.equal(tax(10), 11); });",
    '',
  ].join('\n'),
  'src/words.ts': 'export const shout = (s: string): string => `${s.toUpperCase()}!`;\n',
  'src/words.test.ts': [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { shout } from './words.ts';",
    "test('shout', () => { assert.equal(shout('hi'), 'HI!'); });",
    '',
  ].join('\n'),
};

const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1' };
const PERSON = { GIT_AUTHOR_NAME: 'F', GIT_AUTHOR_EMAIL: 'f@x', GIT_COMMITTER_NAME: 'F', GIT_COMMITTER_EMAIL: 'f@x' };

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...ENV, ...PERSON } });
}

export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly tools: CoEditPort;
  /** Its own tool host (write_file, edit_file and commits go through it), behind the write guard. */
  readonly host: ToolHost;
}

export interface WorldOptions {
  readonly service?: Omit<Partial<CoEditServiceOptions>, 'now' | 'project'>;
  /** The guard each agent's host is wrapped in (the real one: the service). */
  readonly guard?: (service: CoEditService) => SharedPathCheck;
  /** No typecheck or tests (the checks that do not need them run faster). */
  readonly checks?: boolean;
}

export interface World {
  readonly root: string;
  readonly service: CoEditService;
  readonly clock: { now: number };
  readonly agents: Readonly<Record<'ann' | 'bo' | 'cy' | 'dee' | 'eve', Agent>>;
  dispose(): Promise<void>;
}

export async function makeWorld(options: WorldOptions = {}): Promise<World> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'verify-co-edit-')));
  for (const [file, text] of Object.entries(FILES)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  await writeFile(path.join(root, '.gitignore'), `${DATA}/\n`);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'chore: the pricing module');
  git(root, 'checkout', '-qb', 'feat/pricing');
  const gitService = new CuckGitService({
    runner: localGitRunner({ env: { ...ENV, ...PERSON } }),
    repoRoot: root,
    worktreesDir: path.join(root, DATA, 'worktrees'),
    person: null,
    runHooks: false,
  });
  const checks: CoEditCheckPort | null =
    options.checks === false
      ? null
      : snapshotChecks({
          root,
          dataFolder: DATA,
          typecheck: [process.execPath, TSC, '-p', '.'],
          test: [process.execPath, '--test', '--test-concurrency=1'],
          timeoutMs: 120_000,
        });
  const clock = { now: Date.parse('2026-11-16T12:00:00Z') };
  const service = new CoEditService({
    ...options.service,
    now: () => clock.now,
    project: () => ({ root, disk: localDisk(root), git: gitService, checks }),
  });
  const guard = (options.guard ?? ((s: CoEditService) => s))(service);
  const features: Readonly<Record<string, string>> = { eve: 'feature-search' };
  const hosts: ToolHost[] = [];
  const agent = async (id: keyof World['agents']): Promise<Agent> => {
    const name = id.charAt(0).toUpperCase() + id.slice(1);
    const host = guardToolHost(
      await createNodeToolHost({ root, git: true, pty: null, enforce: false }),
      guard,
      PROJECT,
    );
    hosts.push(host);
    const tools = coEditToolPort(service, {
      projectId: PROJECT,
      agentOf: (sessionId) => ({ id: sessionId, name, featureId: features[sessionId] ?? FEATURE }),
    });
    return { id, name, tools, host };
  };
  const agents = {
    ann: await agent('ann'),
    bo: await agent('bo'),
    cy: await agent('cy'),
    dee: await agent('dee'),
    eve: await agent('eve'),
  };
  return {
    root,
    service,
    clock,
    agents,
    async dispose() {
      for (const host of hosts) await host.dispose();
      await checks?.dispose();
      await rm(root, { recursive: true, force: true });
    },
  };
}
