/**
 * The `claude` launcher (A4h.5): it starts Claude Code with the project's assigned Claude account ONLY, refuses a
 * project with none, and never lets another sign-in through. A stand-in `claude` (a script) records what it was given:
 * its config folder, the NAMES of its variables (never a value) and its arguments.
 *
 * Each check runs on the real launcher (no failures) and under a mutant (some). With `CC_REAL_CLAUDE` naming the real
 * `claude` binary, the last block runs the REAL Claude Code through the launcher (its own `auth status`, no model call).
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { envName } from '../brand.ts';
import { EXIT } from '../exit.ts';
import { claudeMain } from './index.ts';
import {
  accountFolder,
  announceLaunch,
  launchClaude,
  launchEnv,
  OTHER_SIGN_INS,
  type ClaudeAccount,
  type LauncherDeps,
} from './launcher.ts';

interface Launched {
  readonly configDir: string | null;
  readonly variables: readonly string[];
  readonly args: readonly string[];
  /** A hash of the key it got (never the key): the test compares it to the canary's. */
  readonly keyHash: string | null;
}

let dir: string;
let binary: string;
let recordFile: string;
let script: string;
const PLANTED = {
  ANTHROPIC_API_KEY: 'planted-key-000000000000',
  CLAUDE_CODE_OAUTH_TOKEN: 'planted-token-0000000000',
  CLAUDE_CONFIG_DIR: '/planted/elsewhere',
  ANTHROPIC_BASE_URL: 'https://planted.example',
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claude-launcher-'));
  recordFile = path.join(dir, 'record.json');
  script = path.join(dir, 'stand-in.mjs');
  await writeFile(
    script,
    `import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR ?? null;
const signedIn = dir !== null && existsSync(join(dir, '.credentials.json'));
if (args[0] === '--version') { process.stdout.write('9.9.9 (stand-in)\\n'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
  process.stdout.write(JSON.stringify({ loggedIn: signedIn, authMethod: signedIn ? 'claude.ai' : 'none' }));
  process.exit(signedIn ? 0 : 1);
}
// 'auth login': the owner signs in through Anthropic's flow; the stand-in leaves what the real one would.
if (args[0] === 'auth' && args[1] === 'login' && dir !== null)
  writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ account: 'signed-in-by-owner' }));
const key = process.env.ANTHROPIC_API_KEY;
writeFileSync(process.env.LAUNCH_RECORD, JSON.stringify({
  configDir: dir,
  variables: Object.keys(process.env).sort(),
  args,
  keyHash: key === undefined ? null : createHash('sha256').update(key).digest('hex'),
}));
`,
  );
  binary = path.join(dir, 'claude');
  await writeFile(binary, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
  await chmod(binary, 0o755);
});
afterAll(async () => rm(dir, { recursive: true, force: true }));

/**
 * How the stand-in starts. On POSIX the launcher's own spawn runs the `claude` script above. Windows cannot execute a
 * script without a shell (the launcher spawns without one, so nothing the person typed after `--` is ever parsed by a
 * shell), so there the stand-in's Node runs it directly, with the options the launcher chose (T3 win-cli, 2026-11-17).
 */
const startStandIn = (command: string, args: readonly string[], options: SpawnOptions): ChildProcess =>
  process.platform === 'win32'
    ? spawn(process.execPath, [script, ...args], options)
    : spawn(command, [...args], options);
const platformSeams: Pick<LauncherDeps, 'spawn'> = process.platform === 'win32' ? { spawn: startStandIn } : {};

const X: ClaudeAccount = { id: 'acct-x', label: 'Precision Max', kind: 'claude-subscription' };
const Y: ClaudeAccount = { id: 'acct-y', label: 'Personal Max', kind: 'claude-subscription' };
/** The person's own Anthropic key, assigned to p4: the launch gets the canary key below, from the "server". */
const K: ClaudeAccount = { id: 'acct-k', label: 'Personal Anthropic key', kind: 'api-key' };
const CANARY = ['canary', 'launch', 'key', '7f3a9c'].join('_');
const CANARY_HASH = createHash('sha256').update(CANARY).digest('hex');
/** p5 has no account of its own: the server answers the person's app default (Y), and says so. */
const assignments: Readonly<Record<string, ClaudeAccount>> = { p1: X, p2: Y, p4: K, p5: { ...Y, viaDefault: true } };
const openKey = (projectId: string): Promise<string> =>
  assignments[projectId]?.kind === 'api-key'
    ? Promise.resolve(CANARY)
    : Promise.reject(new Error('no key for this project'));

async function launch(
  projectId: string,
  seams: Partial<LauncherDeps> = {},
  printed: string[] = [],
): Promise<{ code: number | null; record: Launched | null }> {
  await rm(recordFile, { force: true });
  const configDir = path.join(dir, 'config');
  let code: number | null;
  try {
    code = await launchClaude(
      { projectId, cwd: dir, args: ['--resume', 'abc'] },
      {
        env: { ...process.env, ...PLANTED, LAUNCH_RECORD: recordFile },
        configDir,
        assignment: (id) => Promise.resolve(assignments[id] ?? null),
        openKey,
        binary,
        stdout: { write: (text: string) => printed.push(text) },
        ...platformSeams,
        ...seams,
      },
    );
  } catch (error) {
    printed.push(error instanceof Error ? error.message : String(error));
    code = (error as { code?: number }).code ?? -1;
  }
  const record = existsSync(recordFile) ? (JSON.parse(await readFile(recordFile, 'utf8')) as Launched) : null;
  return { code, record };
}

type Check = (seams?: Partial<LauncherDeps>) => Promise<string[]>;

const checkOwnAccountOnly: Check = async (seams) => {
  const failures: string[] = [];
  const configDir = path.join(dir, 'config');
  const folders: string[] = [];
  for (const [project, account] of [
    ['p1', X],
    ['p2', Y],
  ] as const) {
    const { code, record } = await launch(project, seams);
    if (code !== EXIT.ok || record === null) {
      failures.push(`${project}: Claude Code did not start (${String(code)})`);
      continue;
    }
    if (record.configDir !== accountFolder(configDir, account.id))
      failures.push(`${project}: started with config folder ${String(record.configDir)}, not ${account.label}'s`);
    for (const name of OTHER_SIGN_INS.filter((n) => n !== 'CLAUDE_CONFIG_DIR'))
      if (record.variables.includes(name)) failures.push(`${project}: Claude Code could sign in with ${name}`);
    if (record.args.join(' ') !== '--resume abc') failures.push(`${project}: its options were not passed through`);
    if (record.configDir !== null) {
      folders.push(record.configDir);
      // Windows has no POSIX mode bits (the folder sits in the person's own profile there).
      if (process.platform !== 'win32' && ((await stat(record.configDir)).mode & 0o777) !== 0o700)
        failures.push(`${project}: the folder is not 0700`);
    }
  }
  if (folders.length === 2 && folders[0] === folders[1]) failures.push('two accounts share one config folder');
  return failures;
};

const checkUnassignedRefused: Check = async (seams) => {
  const { code, record } = await launch('p3', seams);
  const failures: string[] = [];
  if (code !== EXIT.auth) failures.push(`an unassigned project exited ${String(code)}, not ${String(EXIT.auth)}`);
  if (record !== null) failures.push('Claude Code was started for a project with no Claude account');
  return failures;
};

/** Mutant: every account signs in through one shared folder. */
const sharedFolder: Partial<LauncherDeps> = {
  folderFor: (configDir) => path.join(configDir, 'claude-accounts', 'shared'),
};
/** Mutant: Claude Code inherits the whole environment (the other sign-ins included). */
const inheritEnv: Partial<LauncherDeps> = {
  spawn: (command: string, args: readonly string[], options: SpawnOptions): ChildProcess =>
    startStandIn(command, args, { ...options, env: { ...process.env, ...PLANTED, ...options.env } }),
};
/** Mutant: an unassigned project falls back to the person's first account. */
const fallback: Partial<LauncherDeps> = { assignment: (id) => Promise.resolve(assignments[id] ?? X) };

/** Every file under `root` whose bytes hold `needle`. */
async function filesHolding(root: string, needle: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if ((await readFile(file)).includes(needle)) found.push(file);
  }
  return found;
}

/** An API-key account runs on that key ONLY, in its own folder, and the key goes nowhere else. */
const checkKeyAccount: Check = async (seams) => {
  const failures: string[] = [];
  const printed: string[] = [];
  const before = process.env['ANTHROPIC_API_KEY'];
  const { code, record } = await launch('p4', seams, printed);
  if (code !== EXIT.ok || record === null) return [`the key account did not start (${String(code)})`];
  if (record.keyHash !== CANARY_HASH) failures.push('Claude Code did not run on the account’s own key');
  if (record.configDir !== accountFolder(path.join(dir, 'config'), K.id))
    failures.push(`the key account ran in ${String(record.configDir)}, not its own folder`);
  for (const name of OTHER_SIGN_INS.filter((n) => n !== 'CLAUDE_CONFIG_DIR' && n !== 'ANTHROPIC_API_KEY'))
    if (record.variables.includes(name)) failures.push(`the key account could sign in with ${name}`);
  if (process.env['ANTHROPIC_API_KEY'] !== before) failures.push('the key was put in the launcher’s own environment');
  if (printed.join('\n').includes(CANARY)) failures.push('the key was printed');
  for (const file of await filesHolding(dir, CANARY)) failures.push(`the key was written to ${file}`);
  const others = await launch('p1', seams);
  if (others.record?.keyHash !== null) failures.push('another project’s Claude Code got a key');
  return failures;
};

/** Mutant: the key is exported into the launcher's own environment (and so to everything it starts afterwards). */
const exportKey: Partial<LauncherDeps> = {
  environment: (env, folder, key) => {
    if (key !== null) process.env['ANTHROPIC_API_KEY'] = key;
    return launchEnv(env, folder, key);
  },
};
/** Mutant: the key account runs in a folder shared with a subscription. */
const sharedWithX: Partial<LauncherDeps> = {
  folderFor: (configDir) => accountFolder(configDir, X.id),
};
/** Mutant: the person's first account stands in for whatever the project says. */
const firstAccount: Partial<LauncherDeps> = { assignment: () => Promise.resolve(X) };
/** Mutant key-in-log: the start line names the key it launches with (as a careless debug line would). */
const keyInLog: Partial<LauncherDeps> = {
  announce: (account, key) => `${announceLaunch(account, key)} (${String(key)})`,
};

/** A project on the app default runs as the default, in the default's own folder, and the line says it is the default. */
const checkDefault: Check = async (seams) => {
  const failures: string[] = [];
  const printed: string[] = [];
  const { code, record } = await launch('p5', seams, printed);
  if (code !== EXIT.ok || record === null) return [`the default did not start (${String(code)})`];
  if (record.configDir !== accountFolder(path.join(dir, 'config'), Y.id))
    failures.push(`the default ran in ${String(record.configDir)}, not ${Y.label}'s folder`);
  if (!printed.join('').includes(`${Y.label} is your default`))
    failures.push('the launch did not say it is the default');
  if (record.keyHash !== null) failures.push('a subscription default got a key');
  return failures;
};

describe('the claude launcher', () => {
  it('runs an API-key account on its own key only, in its own folder, and the key goes nowhere else', async () => {
    const saved = process.env['ANTHROPIC_API_KEY'];
    try {
      expect(await checkKeyAccount()).toEqual([]);
      expect((await checkKeyAccount(exportKey)).length).toBeGreaterThan(0);
      delete process.env['ANTHROPIC_API_KEY'];
      if (saved !== undefined) process.env['ANTHROPIC_API_KEY'] = saved;
      expect((await checkKeyAccount(sharedWithX)).length).toBeGreaterThan(0);
      expect((await checkKeyAccount(firstAccount)).length).toBeGreaterThan(0);
      expect((await checkKeyAccount(keyInLog)).length).toBeGreaterThan(0);
    } finally {
      delete process.env['ANTHROPIC_API_KEY'];
      if (saved !== undefined) process.env['ANTHROPIC_API_KEY'] = saved;
    }
  });

  it('starts Claude Code as the project’s assigned account only', async () => {
    expect(await checkOwnAccountOnly()).toEqual([]);
    expect((await checkOwnAccountOnly(sharedFolder)).length).toBeGreaterThan(0);
    expect((await checkOwnAccountOnly(inheritEnv)).length).toBeGreaterThan(0);
  });

  it('runs a project with no account of its own as the app default the server names, in the default’s folder', async () => {
    expect(await checkDefault()).toEqual([]);
    expect((await checkDefault(sharedFolder)).length).toBeGreaterThan(0);
    expect((await checkDefault(firstAccount)).length).toBeGreaterThan(0);
  });

  it('refuses a project with no Claude account and never falls back', async () => {
    expect(await checkUnassignedRefused()).toEqual([]);
    expect((await checkUnassignedRefused(fallback)).length).toBeGreaterThan(0);
  });

  it('asks the server through the real client (the mock backend) and refuses an unassigned project', async () => {
    const out: string[] = [];
    const io = {
      env: {
        ...process.env,
        ...PLANTED,
        LAUNCH_RECORD: recordFile,
        [envName('CONFIG_DIR')]: path.join(dir, 'cli-config'),
        [envName('STATE_DIR')]: path.join(dir, 'cli-state'),
      },
      cwd: dir,
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => out.push(text) },
    };
    await rm(recordFile, { force: true });
    expect(
      await claudeMain(['--mock', '--project', 'proj-tiny-math', '--', '-p', 'hi'], io, { binary, ...platformSeams }),
    ).toBe(EXIT.ok);
    const record = JSON.parse(await readFile(recordFile, 'utf8')) as Launched;
    expect(record.configDir).toBe(accountFolder(path.join(dir, 'cli-config'), 'ai-account-claude-1'));
    expect(record.args).toEqual(['-p', 'hi']);
    expect(out.join('')).toContain('Precision Max');
    await rm(recordFile, { force: true });
    // A project the server does not have: refused (not found), nothing started.
    expect(await claudeMain(['--mock', '--project', 'another-project'], io, { binary, ...platformSeams })).toBe(
      EXIT.failed,
    );
    expect(existsSync(recordFile)).toBe(false);
    // The server answers "no Claude account" for the project: signed-out exit, nothing started, no fallback.
    const unassigned = { ...io, env: { ...io.env, [envName('MOCK_SCENARIO')]: 'getClaudeAccount:empty' } };
    expect(await claudeMain(['--mock', '--project', 'proj-tiny-math'], unassigned, { binary, ...platformSeams })).toBe(
      EXIT.auth,
    );
    expect(existsSync(recordFile)).toBe(false);
    expect(await claudeMain(['--mock'], io, { binary, ...platformSeams })).toBe(EXIT.usage);
    expect(await claudeMain(['--bogus'], io, { binary, ...platformSeams })).toBe(EXIT.usage);
  });
});

describe('claude sign-in and status', () => {
  const ioFor = (out: string[], extra: Record<string, string> = {}) => ({
    env: {
      ...process.env,
      ...PLANTED,
      LAUNCH_RECORD: recordFile,
      [envName('CONFIG_DIR')]: path.join(dir, 'cli-config'),
      [envName('STATE_DIR')]: path.join(dir, 'cli-state'),
      ...extra,
    },
    cwd: dir,
    stdout: { write: (text: string) => out.push(text) },
    stderr: { write: (text: string) => out.push(text) },
  });

  /** `sign-in` runs Claude Code's own login under the account's folder, and `status` reads only Claude Code's answer. */
  const checkSignIn = async (seams: Pick<LauncherDeps, 'folderFor'> = {}): Promise<string[]> => {
    const failures: string[] = [];
    const out: string[] = [];
    const io = ioFor(out);
    const own = accountFolder(path.join(dir, 'cli-config'), 'ai-account-claude-1');
    await rm(own, { recursive: true, force: true });
    const all = { binary, ...platformSeams, ...seams };
    const status = ['status', '--mock', '--account', 'ai-account-claude-1'];
    if ((await claudeMain(status, io, all)) !== EXIT.auth) failures.push('a new account did not read "not signed in"');
    await rm(recordFile, { force: true });
    if ((await claudeMain(['sign-in', '--mock', '--account', 'ai-account-claude-1'], io, all)) !== EXIT.ok)
      failures.push('sign-in did not finish');
    const record = existsSync(recordFile) ? (JSON.parse(await readFile(recordFile, 'utf8')) as Launched) : null;
    if (record?.args.join(' ') !== 'auth login --claudeai')
      failures.push('sign-in did not run Claude Code’s own login');
    if (record?.configDir !== own)
      failures.push(`sign-in ran under ${String(record?.configDir)}, not the account’s folder`);
    for (const name of OTHER_SIGN_INS.filter((n) => n !== 'CLAUDE_CONFIG_DIR'))
      if (record?.variables.includes(name) === true) failures.push(`the sign-in could see ${name}`);
    if ((await claudeMain(status, io, all)) !== EXIT.ok) failures.push('a signed-in account did not read "signed in"');
    return failures;
  };

  it('signs an account in through Claude Code’s own login, under that account’s folder', async () => {
    expect(await checkSignIn()).toEqual([]);
    const shared = { folderFor: (configDir: string) => path.join(configDir, 'claude-accounts', 'shared') };
    expect((await checkSignIn(shared)).length).toBeGreaterThan(0);
  });

  it('signs a server-named folder in with no server, refuses a relative or linked folder, and a key', async () => {
    const out: string[] = [];
    const io = ioFor(out);
    const folder = path.join(dir, 'server-engine', 'config');
    await rm(recordFile, { force: true });
    expect(await claudeMain(['sign-in', '--folder', folder], io, { binary, ...platformSeams })).toBe(EXIT.ok);
    const record = JSON.parse(await readFile(recordFile, 'utf8')) as Launched;
    expect(record.configDir).toBe(folder);
    expect(record.args).toEqual(['auth', 'login', '--claudeai']);
    expect(await claudeMain(['status', '--folder', folder], io, { binary, ...platformSeams })).toBe(EXIT.ok);
    expect(await claudeMain(['sign-in', '--folder', 'relative/x'], io, { binary })).toBe(EXIT.usage);
    expect(await claudeMain(['sign-in', '--folder', folder, '--account', 'a'], io, { binary })).toBe(EXIT.usage);
    // An Anthropic key needs no sign-in: refused, nothing started.
    await rm(recordFile, { force: true });
    expect(await claudeMain(['sign-in', '--mock', '--account', 'ai-account-1'], io, { binary })).toBe(EXIT.usage);
    expect(existsSync(recordFile)).toBe(false);
  });

  it('says plainly when Claude Code is not installed', async () => {
    const out: string[] = [];
    const missing = path.join(dir, 'no-such-claude');
    const folder = path.join(dir, 'server-engine', 'config');
    expect(await claudeMain(['status', '--folder', folder], ioFor(out), { binary: missing })).toBe(EXIT.failed);
    expect(out.join('')).toContain('not installed');
  });
});

/**
 * The REAL Claude Code (`CC_REAL_CLAUDE=<path to claude>`): the launcher starts the unmodified binary under the
 * account's own folder, and Claude Code's own `auth status` says what it would run as. No model is called and nothing
 * is signed in: a subscription account's fresh folder must read signed OUT even though the host's environment carries
 * a planted key and the host's own Claude Code may be signed in, and an API-key account must read signed in on
 * `ANTHROPIC_API_KEY` (the canary, which Claude Code does not check offline) in its own folder.
 */
const REAL = process.env['CC_REAL_CLAUDE'];
interface RealStatus {
  readonly loggedIn: boolean;
  readonly authMethod: string;
  readonly configDirectory: string;
  readonly apiKeySource?: string;
}

describe.runIf(REAL !== undefined && REAL !== '')('the claude launcher, on the real Claude Code binary', () => {
  const realStatus = async (projectId: string, seams: Partial<LauncherDeps> = {}) => {
    let out = '';
    const capture = (command: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
      const child = spawn(command, [...args], { ...options, stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        out += chunk;
      });
      return child;
    };
    const configDir = path.join(dir, 'real-config');
    const printed: string[] = [];
    await launchClaude(
      { projectId, cwd: dir, args: ['auth', 'status', '--json'] },
      {
        env: { ...process.env, ...PLANTED },
        configDir,
        assignment: (id) => Promise.resolve(assignments[id] ?? null),
        openKey,
        binary: REAL ?? 'claude',
        stdout: { write: (text: string) => printed.push(text) },
        spawn: capture,
        ...seams,
      },
    );
    return { status: JSON.parse(out) as RealStatus, printed: printed.join(''), configDir };
  };

  const checkReal: Check = async (seams) => {
    const failures: string[] = [];
    const sub = await realStatus('p1', seams);
    if (sub.status.loggedIn) failures.push(`a fresh subscription folder reads signed in (${sub.status.authMethod})`);
    if (sub.status.configDirectory !== accountFolder(sub.configDir, X.id))
      failures.push(`Claude Code used ${sub.status.configDirectory}, not ${X.label}'s folder`);
    const key = await realStatus('p4', seams);
    if (!key.status.loggedIn || key.status.authMethod !== 'api_key' || key.status.apiKeySource !== 'ANTHROPIC_API_KEY')
      failures.push('the key account did not run on its own key');
    if (key.status.configDirectory !== accountFolder(key.configDir, K.id))
      failures.push(`the key account used ${key.status.configDirectory}, not its own folder`);
    if (key.printed.includes(CANARY)) failures.push('the key was printed');
    return failures;
  };

  it('runs the unmodified binary as the project’s account only, in that account’s folder', async () => {
    expect(await checkReal()).toEqual([]);
    // Mutant: the real binary inherits the host's environment (its planted key signs it in).
    const inherit: Partial<LauncherDeps> = {
      environment: (env, folder, key) => ({
        ...(env as Record<string, string>),
        ...launchEnv(env, folder, key),
        ...PLANTED,
        CLAUDE_CONFIG_DIR: folder,
      }),
    };
    expect((await checkReal(inherit)).length).toBeGreaterThan(0);
    // Mutant: every account runs in one shared folder.
    expect((await checkReal(sharedFolder)).length).toBeGreaterThan(0);
  }, 60_000);
});
