/**
 * `cuck claude` on the app folder's ONE local engine (A4h.5, L.15): since local is the default, a plain `cuck claude`
 * must reach the engine's accounts module (real engine, real SDK client, real HTTP), never refuse. A stand-in `claude`
 * records its config folder and the NAMES of its variables:
 *
 *  - a project's own Claude account runs as that account, in that account's own folder, and no other sign-in leaks in;
 *  - a project with none runs as the app default ONLY when the person set one (and says so);
 *  - with no assignment and no default it exits 4 and starts nothing (never the first account);
 *  - `status` works the same way, on the engine.
 *
 * Mutants (each must fail the checks): first account, shared folder, inherited environment.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claudeMain } from '../src/claude/index.ts';
import { OTHER_SIGN_INS } from '../src/claude/launcher.ts';
import { connect } from '../src/connect.ts';
import { EXIT } from '../src/exit.ts';
import { cliPaths } from '../src/paths.ts';
import { SessionStore } from '../src/sessions.ts';
import { testEnv, type TestEnv } from './helpers.ts';

interface Launched {
  readonly configDir: string | null;
  readonly variables: readonly string[];
}

const PLANTED = {
  ANTHROPIC_API_KEY: 'planted-key-000000000000',
  CLAUDE_CODE_OAUTH_TOKEN: 'planted-token-0000000000',
  CLAUDE_CONFIG_DIR: '/planted/elsewhere',
};

let t: TestEnv;
let work: string;
let binary: string;
let recordFile: string;
let script: string;
let projectOwn: string;
let projectBare: string;
let accountOwn: string;
let accountDefault: string;

beforeAll(async () => {
  t = await testEnv();
  work = path.join(t.dir, 'work');
  await mkdir(work, { recursive: true });
  recordFile = path.join(t.dir, 'record.json');
  script = path.join(t.dir, 'stand-in.mjs');
  await writeFile(
    script,
    `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--version') { process.stdout.write('9.9.9 (stand-in)\\n'); process.exit(0); }
if (args[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: false })); process.exit(1); }
writeFileSync(process.env.LAUNCH_RECORD, JSON.stringify({ configDir: process.env.CLAUDE_CONFIG_DIR ?? null, variables: Object.keys(process.env).sort() }));
`,
  );
  binary = path.join(t.dir, 'claude');
  await writeFile(binary, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
  await chmod(binary, 0o755);
  // The person's setup, once, on the folder's engine (what Settings does): two accounts, two projects.
  const connection = await connect({ mock: false, server: 'local', paths: cliPaths(t.env), env: t.env });
  try {
    const api = connection.client.api;
    const make = async (label: string): Promise<string> =>
      (await api.createAiAccount({ label, vendor: 'anthropic', scope: 'person', kind: 'claude-subscription' })).id;
    accountOwn = await make('Own Max');
    accountDefault = await make('Default Max');
    const project = async (name: string): Promise<string> =>
      (await api.createCodeProject({ name, source: { kind: 'empty' } })).id;
    projectOwn = await project('own');
    projectBare = await project('bare');
    await api.setClaudeAccount(projectOwn, { accountId: accountOwn });
  } finally {
    await connection.dispose();
  }
}, 120_000);

afterAll(async () => {
  await t.dispose();
});

const startStandIn = (command: string, args: readonly string[], options: SpawnOptions): ChildProcess =>
  process.platform === 'win32'
    ? spawn(process.execPath, [script, ...args], options)
    : spawn(command, [...args], options);

function io(out: string[]) {
  return {
    env: { ...t.env, ...PLANTED, LAUNCH_RECORD: recordFile },
    cwd: work,
    stdout: { write: (text: string) => out.push(text) },
    stderr: { write: (text: string) => out.push(text) },
  };
}

type Seams = NonNullable<Parameters<typeof claudeMain>[2]>;

async function launch(
  project: string,
  seams: Seams = {},
): Promise<{ code: number; record: Launched | null; out: string }> {
  await rm(recordFile, { force: true });
  const out: string[] = [];
  const code = await claudeMain(['--server', 'local', '--project', project, '--', '-p', 'hi'], io(out), {
    binary,
    spawn: startStandIn,
    ...seams,
  });
  const record = existsSync(recordFile) ? (JSON.parse(await readFile(recordFile, 'utf8')) as Launched) : null;
  return { code, record, out: out.join('') };
}

/**
 * The account's folder on this computer: the engine's own (2026-11-20: the app's runs and the terminal share one
 * sign-in and one set of sessions), as the engine names it.
 */
async function folderOf(accountId: string): Promise<string> {
  const connection = await connect({ mock: false, server: 'local', paths: cliPaths(t.env), env: t.env });
  try {
    const folder = (await connection.client.api.getClaudeSignIn(accountId)).configFolder;
    if (folder === null) throw new Error('no folder');
    return folder;
  } finally {
    await connection.dispose();
  }
}

async function checkOwn(seams: Seams = {}): Promise<string[]> {
  const failures: string[] = [];
  const { code, record } = await launch(projectOwn, seams);
  if (code !== EXIT.ok || record === null) return [`the assigned project did not start (${String(code)})`];
  if (record.configDir !== (await folderOf(accountOwn)))
    failures.push(`ran in ${String(record.configDir)}, not its own folder`);
  for (const name of OTHER_SIGN_INS.filter((n) => n !== 'CLAUDE_CONFIG_DIR'))
    if (record.variables.includes(name)) failures.push(`could sign in with ${name}`);
  return failures;
}

async function checkDefault(seams: Seams = {}): Promise<string[]> {
  const failures: string[] = [];
  const { code, record, out } = await launch(projectBare, seams);
  if (code !== EXIT.ok || record === null) return [`the default did not start (${String(code)})`];
  if (record.configDir !== (await folderOf(accountDefault)))
    failures.push(`ran in ${String(record.configDir)}, not the default's`);
  if (!out.includes('Default Max is your default')) failures.push('it did not say it is the default');
  return failures;
}

const firstAccount: Seams = {
  assignment: () => Promise.resolve({ id: accountOwn, label: 'Own Max', kind: 'claude-subscription' }),
};
const sharedFolder: Seams = { folderFor: (configDir) => path.join(configDir, 'claude-accounts', 'shared') };
const inheritEnv: Seams = {
  spawn: (command, args, options) =>
    startStandIn(command, args, { ...options, env: { ...process.env, ...PLANTED, ...options.env } }),
};

describe('cuck claude on the local engine', () => {
  it('starts as the project’s own account only, in its own folder (mutants: shared folder, inherited env)', async () => {
    expect(await checkOwn()).toEqual([]);
    expect((await checkOwn(sharedFolder)).length).toBeGreaterThan(0);
    expect((await checkOwn(inheritEnv)).length).toBeGreaterThan(0);
  }, 120_000);

  it('exits 4 and starts nothing with no assignment and no default (mutant: first account)', async () => {
    const refused = await launch(projectBare);
    expect(refused.code).toBe(EXIT.auth);
    expect(refused.record).toBeNull();
    expect(refused.out).not.toContain('needs a server');
    // The mutant would start Claude Code as the first account: the real launcher never does.
    expect((await launch(projectBare, firstAccount)).record).not.toBeNull();
  }, 120_000);

  it('uses the app default only once the person set one, and says so (mutants: first account, shared folder)', async () => {
    const connection = await connect({ mock: false, server: 'local', paths: cliPaths(t.env), env: t.env });
    try {
      await connection.client.api.setClaudeDefault({ accountId: accountDefault });
    } finally {
      await connection.dispose();
    }
    expect(await checkDefault()).toEqual([]);
    expect((await checkDefault(firstAccount)).length).toBeGreaterThan(0);
    expect((await checkDefault(sharedFolder)).length).toBeGreaterThan(0);
    // The project's own account still wins over the default.
    expect(await checkOwn()).toEqual([]);
  }, 120_000);

  it('finds the folder’s linked project on the engine, and status reaches it too', async () => {
    await new SessionStore(cliPaths(t.env).sessions, work).setProjectId('local', projectOwn);
    await rm(recordFile, { force: true });
    const out: string[] = [];
    expect(await claudeMain(['--server', 'local'], io(out), { binary, spawn: startStandIn })).toBe(EXIT.ok);
    expect((JSON.parse(await readFile(recordFile, 'utf8')) as Launched).configDir).toBe(await folderOf(accountOwn));
    const status: string[] = [];
    // Nobody ran this account's sign-in: `status` reaches the engine's account (it names it) and does not say signed in.
    expect(await claudeMain(['status', '--server', 'local'], io(status), { binary, spawn: startStandIn })).not.toBe(
      EXIT.ok,
    );
    expect(status.join('')).toContain('Own Max');
  }, 120_000);
});
