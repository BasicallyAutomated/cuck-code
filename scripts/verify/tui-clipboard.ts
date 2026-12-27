/**
 * verify-tui-clipboard (A2.42): Copy in the terminal UI lands on the clipboard through tmux over SSH. The proof runs a
 * PRIVATE sshd (this user, 127.0.0.1, a random port, throwaway keys) and private tmux servers (their own sockets), so
 * nothing on the machine is touched, and stops every one of them at the end.
 *
 *   A  tmux here → ssh → the TUI's copy over there: the escape crosses the SSH connection and this tmux
 *      (`set-clipboard on`) takes it into its paste buffer
 *   B  ssh → tmux over there → the TUI's copy inside it ($TMUX set: plain, then tmux passthrough): that tmux's buffer
 *
 * The far side copies exactly as Ctrl+Y does (scripts/verify/lib/osc52-emit.ts → copyToClipboard). The buffer must
 * hold exactly the text, unicode and all. CONTROLS (each must leave no buffer): tmux with `set-clipboard off` (the
 * check measures the escape, not something else), and the MUTANT `--raw` (the text printed instead of the escape).
 *
 *   node scripts/verify/tui-clipboard.ts
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EMITTER = path.join(ROOT, 'scripts/verify/lib/osc52-emit.ts');
const TEXT = "pnpm test -- --run && echo 'héllo ✓ — copied over ssh'";
const work = mkdtempSync(path.join(tmpdir(), 'cc57-osc52-'));
const sockets: string[] = [];
const procs: { sshd: ChildProcess | null } = { sshd: null };

function run(command: string, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
    server.on('error', reject);
  });
}

function keygen(name: string): string {
  const file = path.join(work, name);
  const made = run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
  if (made.status !== 0) throw new Error(`ssh-keygen: ${made.stderr}`);
  return file;
}

async function startSshd(): Promise<{ port: number; key: string }> {
  const hostKey = keygen('host_key');
  const userKey = keygen('user_key');
  writeFileSync(path.join(work, 'authorized_keys'), run('cat', [`${userKey}.pub`]).stdout, { mode: 0o600 });
  const port = await freePort();
  const config = path.join(work, 'sshd_config');
  writeFileSync(
    config,
    [
      `Port ${String(port)}`,
      'ListenAddress 127.0.0.1',
      `HostKey ${hostKey}`,
      `AuthorizedKeysFile ${path.join(work, 'authorized_keys')}`,
      `PidFile ${path.join(work, 'sshd.pid')}`,
      `AllowUsers ${userInfo().username}`,
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'UsePAM no',
      'StrictModes no',
      'PrintMotd no',
      '',
    ].join('\n'),
  );
  procs.sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await sleep(100);
    if (sshOk(port, userKey)) return { port, key: userKey };
  }
  throw new Error('the private sshd did not answer');
}

function sshArgs(port: number, key: string): string[] {
  return [
    '-p',
    String(port),
    '-i',
    key,
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=no',
    '-o',
    `UserKnownHostsFile=${path.join(work, 'known_hosts')}`,
    '-o',
    'LogLevel=ERROR',
  ];
}

function sshOk(port: number, key: string): boolean {
  return run('ssh', [...sshArgs(port, key), '127.0.0.1', 'true']).status === 0;
}

const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

function tmux(socket: string, ...args: string[]): ReturnType<typeof run> {
  return run('tmux', ['-L', socket, '-f', '/dev/null', ...args]);
}

/** A private tmux server whose one pane runs `command`; answers its socket once the pane has exited. */
async function inTmux(socket: string, clipboard: 'on' | 'off', command: string): Promise<void> {
  sockets.push(socket);
  const started = tmux(socket, 'new-session', '-d', '-s', 'v', '-x', '120', '-y', '40', 'sleep 30');
  if (started.status !== 0) throw new Error(`tmux: ${started.stderr}`);
  tmux(socket, 'set-option', '-g', 'set-clipboard', clipboard);
  tmux(socket, 'set-option', '-g', 'remain-on-exit', 'on');
  tmux(socket, 'new-window', '-t', 'v', '-n', 'copy', command);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await sleep(100);
    const dead = tmux(socket, 'display-message', '-p', '-t', 'v:copy', '#{pane_dead}').stdout.trim();
    if (dead === '1') return;
  }
  throw new Error(`the pane in ${socket} did not finish`);
}

/** The tmux server's newest paste buffer, or null when it has none. */
function buffer(socket: string): string | null {
  const shown = tmux(socket, 'show-buffer');
  return shown.status === 0 ? shown.stdout : null;
}

const emit = (mode: '' | '--raw'): string =>
  [process.execPath, EMITTER, Buffer.from(TEXT, 'utf8').toString('base64'), mode]
    .filter((part) => part !== '')
    .map(quote)
    .join(' ');

type Case = (ssh: { port: number; key: string }) => Promise<string | null>;

/** A: this tmux holds the SSH session; the copy runs over there. Answers the buffer. */
const overSsh =
  (clipboard: 'on' | 'off', mode: '' | '--raw', socket: string): Case =>
  async ({ port, key }) => {
    const command = ['ssh', '-tt', ...sshArgs(port, key), '127.0.0.1', emit(mode)].map(quote).join(' ');
    await inTmux(socket, clipboard, command);
    return buffer(socket);
  };

/** B: SSH in, then a tmux over there runs the copy (its pane has $TMUX). Answers that tmux's buffer. */
const tmuxOverThere =
  (mode: '' | '--raw', socket: string): Case =>
  ({ port, key }) => {
    sockets.push(socket);
    const remote = [
      `tmux -L ${socket} -f /dev/null new-session -d -s v -x 120 -y 40 'sleep 30'`,
      `tmux -L ${socket} set-option -g set-clipboard on`,
      `tmux -L ${socket} set-option -g remain-on-exit on`,
      `tmux -L ${socket} new-window -t v -n copy ${quote(`printf '%s' "$TMUX" > ${path.join(work, `${socket}.tmux`)}; ${emit(mode)}`)}`,
      'sleep 2',
    ].join(' && ');
    const ran = run('ssh', [...sshArgs(port, key), '127.0.0.1', remote]);
    if (ran.status !== 0) throw new Error(`ssh: ${ran.stderr}`);
    const inside = run('cat', [path.join(work, `${socket}.tmux`)]).stdout;
    if (inside === '') throw new Error('the copy over there did not run inside tmux ($TMUX was empty)');
    return Promise.resolve(buffer(socket));
  };

const tag = `cc57o52${String(process.pid)}`;
const CHECKS: readonly (readonly [string, Case, 'lands' | 'none'])[] = [
  ['A: tmux here → ssh → copy over there lands in this tmux', overSsh('on', '', `${tag}a`), 'lands'],
  ['B: ssh → tmux over there → copy inside it lands in that tmux', tmuxOverThere('', `${tag}b`), 'lands'],
  ['control: with set-clipboard off nothing lands (the check reads the escape)', overSsh('off', '', `${tag}c`), 'none'],
  ['mutant --raw (the text printed, no escape) is caught over ssh', overSsh('on', '--raw', `${tag}d`), 'none'],
  ['mutant --raw is caught inside tmux over there', tmuxOverThere('--raw', `${tag}e`), 'none'],
];

let failed = false;
try {
  if (run('tmux', ['-V']).status !== 0) throw new Error('tmux is not installed');
  const ssh = await startSshd();
  process.stdout.write(`private sshd on 127.0.0.1:${String(ssh.port)} (${run('tmux', ['-V']).stdout.trim()})\n`);
  for (const [name, check, expected] of CHECKS) {
    const got = await check(ssh);
    const ok = expected === 'lands' ? got === TEXT : !(got?.includes(TEXT) ?? false);
    if (!ok) failed = true;
    process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}  (buffer: ${got === null ? 'none' : JSON.stringify(got)})\n`);
  }
} catch (error) {
  failed = true;
  process.stdout.write(`FAIL ${error instanceof Error ? error.message : String(error)}\n`);
} finally {
  for (const socket of sockets) tmux(socket, 'kill-server');
  procs.sshd?.kill('SIGTERM');
  rmSync(work, { recursive: true, force: true });
}
process.stdout.write(failed ? '\nverify-tui-clipboard: FAILED\n' : '\nverify-tui-clipboard: 5 checks passed\n');
process.exit(failed ? 1 : 0);
