/**
 * git with nothing of the repository's executed (Cuck Code accounts phase 5): for a repository someone who is not an
 * admin may write, the app's own git calls on this machine must not run code that repository's config names. git
 * runs programs from config in these places (git 2.39 config docs), each overridden at the command line's level (the
 * highest: `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`, which also never mis-splits a key holding `=`):
 *
 *  - hooks (post-checkout, post-commit, reference-transaction, pre-commit, …): `core.hooksPath=/dev/null`;
 *  - the file-system monitor, run on status and every index refresh: `core.fsmonitor=false`;
 *  - fixed program keys: the ssh, proxy, askpass, pager, editors, alternate-refs command, credential helpers, signing
 *    programs (and signing itself off), and the `ext::` transport (`NEUTRAL_GIT_CONFIG`);
 *  - keys the repository names or chooses the name of (`DRIVER_KEYS`): a filter's clean/smudge/process, a diff
 *    driver's textconv/command, `diff.external`, a merge driver, a pager per command. These are read first (`git config
 *    --get-regexp`, which reads every scope and follows includes without running anything) and each one found is set to
 *    a harmless program or none (`neutralValueOf`).
 *
 * Not covered here: a named remote's `uploadpack` / `receivepack` / `vcs` (git takes the FIRST value given, so the
 * repository's would win over this). The app's own git never fetches or pushes a named remote: its transfers are a
 * bundle (../../../../server/features/git/collect.ts) and a pinned https push with `protocol.allow=never` (push.ts).
 *
 * Reading the keys first costs one more git call per call; a repository naming more than MAX_DRIVER_KEYS is refused.
 */
import { spawn } from 'node:child_process';
import { ToolFailure } from '../protocol/errors.ts';
import type { GitRun, GitSpawn } from './git.ts';

export const NEUTRAL_GIT_CONFIG: readonly (readonly [string, string])[] = [
  ['core.hooksPath', '/dev/null'],
  ['core.fsmonitor', 'false'],
  ['core.sshCommand', 'ssh'],
  ['core.gitProxy', ''],
  ['core.askPass', ''],
  ['core.pager', 'cat'],
  ['core.editor', 'true'],
  ['sequence.editor', 'true'],
  ['core.alternateRefsCommand', ''],
  ['credential.helper', ''],
  ['gpg.program', 'false'],
  ['gpg.openpgp.program', 'false'],
  ['gpg.x509.program', 'false'],
  ['gpg.ssh.program', 'false'],
  ['gpg.ssh.defaultKeyCommand', ''],
  ['commit.gpgSign', 'false'],
  ['tag.gpgSign', 'false'],
  ['push.gpgSign', 'false'],
  ['log.showSignature', 'false'],
  ['protocol.ext.allow', 'never'],
];

/** The keys a repository names that run a program (read, then each set to `neutralValueOf`). */
export const DRIVER_KEYS = [
  '^(filter|diff|merge)\\..+\\.(clean|smudge|process|textconv|command|driver)$',
  '^pager\\..+$',
  '^diff\\.external$',
].join('|');

export const MAX_DRIVER_KEYS = 200;

/**
 * What a program key named by the repository is set to (each checked with git 2.39): a filter's clean and smudge and a
 * diff's textconv to `cat` (the bytes as they are), an external diff command (a driver's, or `diff.external`) to `true`
 * (it diffs as empty; an empty one would be run, and fail), a pager to `false` (none), anything else (a filter's
 * process, a merge driver) empty: none, or a refusal from git (which fails the call, never runs the repository's).
 */
export function neutralValueOf(key: string): string {
  if (key.startsWith('pager.')) return 'false';
  if (/\.(clean|smudge|textconv)$/i.test(key)) return 'cat';
  if (/^diff\..+\.command$/i.test(key) || key === 'diff.external') return 'true';
  return '';
}

/** `pairs` as command-line config through the environment, after any `base` already carries. */
export function gitConfigEnv(
  pairs: readonly (readonly [string, string])[],
  base: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const start = Number.parseInt(base['GIT_CONFIG_COUNT'] ?? '0', 10) || 0;
  const out: Record<string, string> = { GIT_CONFIG_COUNT: String(start + pairs.length) };
  pairs.forEach(([key, value], index) => {
    out[`GIT_CONFIG_KEY_${String(start + index)}`] = key;
    out[`GIT_CONFIG_VALUE_${String(start + index)}`] = value;
  });
  return out;
}

const STDERR_CAP = 8_000;

function runGit(
  binary: string,
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
  signal: AbortSignal | undefined,
  maxOutputBytes: number,
  stdin?: string,
): Promise<GitRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, argv, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(signal === undefined ? {} : { signal }),
    });
    const out: Buffer[] = [];
    let bytes = 0;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= maxOutputBytes) out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_CAP) stderr += chunk.toString('utf8');
    });
    child.stdin.on('error', () => {
      // git did not read its input.
    });
    child.stdin.end(stdin ?? '');
    child.once('error', (error) => {
      if ((error as { code?: unknown }).code === 'ENOENT') {
        reject(new ToolFailure('unsupported', 'git is not installed on this host'));
      } else reject(error);
    });
    child.once('close', (code) => {
      resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: stderr.slice(0, STDERR_CAP), code });
    });
  });
}

/**
 * The environment additions that run git in `cwd` with nothing of the repository's executed: the fixed keys, and
 * every program key the repository (or the person's config) names there, each set to `neutralValueOf`.
 */
export async function neutralGitEnv(
  binary: string,
  cwd: string,
  env: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const fixed = gitConfigEnv(NEUTRAL_GIT_CONFIG, env);
  const listed = await runGit(
    binary,
    ['--no-pager', 'config', '--null', '--name-only', '--get-regexp', DRIVER_KEYS],
    cwd,
    { ...env, ...fixed, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    signal,
    1024 * 1024,
  );
  // 1: no key matched. Anything else but 0 is not trusted to have read the config: refused.
  if (listed.code !== 0 && listed.code !== 1)
    throw new ToolFailure('git_error', 'git could not read the repository’s config to run safely', {
      stderr: listed.stderr.trim(),
    });
  const keys = listed.code === 1 ? [] : listed.stdout.split('\u0000').filter((key) => key !== '');
  if (keys.length > MAX_DRIVER_KEYS)
    throw new ToolFailure('git_error', 'the repository’s config names too many programs to run git safely');
  const drivers = keys.map((key): readonly [string, string] => [key, neutralValueOf(key)]);
  return gitConfigEnv([...NEUTRAL_GIT_CONFIG, ...drivers], env);
}

/**
 * A `GitSpawn` that runs git on this machine in `root` with nothing of the repository's executed (`neutralGitEnv`
 * before every call): what a host passes as its git `spawn` for a repository someone who is not an admin may write.
 */
export function neutralGitSpawn(root: string, binary = 'git'): GitSpawn {
  return async (argv, options) => {
    const extra = await neutralGitEnv(binary, root, options.env, options.signal);
    return runGit(
      binary,
      argv,
      root,
      { ...options.env, ...extra },
      options.signal,
      options.maxOutputBytes,
      options.stdin,
    );
  };
}
