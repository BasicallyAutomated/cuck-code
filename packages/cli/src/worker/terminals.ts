/**
 * Terminals in a worker session (protocol 1.3 `tty.*`, A3.6): what the Code tab's terminal is when the project runs
 * on a worker. Where the shell runs follows the session's placement, as every command of the session does:
 *
 *  - SANDBOX: an interactive shell on a TTY exec in the container the worker's runner made for the session's folder
 *    (runner/src/terminals.ts: the sandbox user, a fixed environment, network none), sized and resized for real;
 *  - DIRECT (and Full): a shell on this machine in the session's folder, started inside the lease's request the way
 *    its commands are (a systemd scope or prlimit, ../../../tool-host/src/node/enforce; none for Full), over pipes
 *    like the CLI's own terminals (no TTY: `resize` does nothing there), with the scrubbed environment commands get.
 *
 * The worker announces the terminal frames only when this handler is installed (./command.ts). The output's offsets,
 * the log a reconnect replays from and the session's end closing them are the wire's (worker-terminals.ts).
 */
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { createEnforcer, type EnforcementFacts } from '../../../tool-host/src/node/enforce/index.ts';
import { EnvPolicy } from '../../../tool-host/src/policy/env.ts';
import {
  sessionLimits,
  type SessionOpenMessage,
  type WorkerJobLimits,
} from '../../../tool-host/src/protocol/worker.ts';
import type { TtyOpenMessage } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { TerminalEvents, TerminalProcess } from '../../../tool-host/src/wire/worker-terminals.ts';
import type { WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';

const WORK = '/work';

/** Whether `candidate` (resolved) is `root` or inside it (./command.ts has the same check for session roots). */
function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}
const HANGUP_GRACE_MS = 1_000;
/** One counter per process, so two leases' terminals never share a scope unit name (cf. cc61's commands). */
let started = 0;

/** The terminal handler a worker installs; `sandboxes` null: Direct sessions only (no runner here). */
export function terminalHandler(
  sandboxes: WorkerSandboxes | null,
  env: Readonly<Record<string, string | undefined>>,
  /** The machine's enforcement facts (tests only; default: probed). */
  facts?: EnforcementFacts,
  /** The machine's own memory gate (`--lease-prefix`): a Direct terminal runs under it too. */
  gatePrefix: readonly string[] | null = null,
): (order: TtyOpenMessage, open: SessionOpenMessage, events: TerminalEvents) => Promise<TerminalProcess> {
  return async (order, open, events) => {
    const limits = sessionLimits(open);
    if (limits === 'invalid') throw new Error('the lease’s limits are malformed');
    if (open.placement === 'sandbox') {
      const openTerminal = sandboxes?.openTerminal?.bind(sandboxes);
      if (sandboxes === null || openTerminal === undefined) throw new Error('this worker’s runner opens no terminals');
      // The session's own container: the folder its host was made for, in the profile its limits chose.
      const profile = limits === null ? undefined : (sandboxes.profileWithin(limits) ?? undefined);
      const sandboxId = await sandboxes.ensure(await realpath(open.root), open.s, profile);
      const cwd = order.cwd === undefined ? WORK : `${WORK}/${order.cwd}`;
      return openTerminal(sandboxId, { cwd, cols: order.cols, rows: order.rows }, events);
    }
    return directTerminal(order, open, limits, env, events, facts, gatePrefix);
  };
}

/** A Direct session's terminal: a shell in the folder, inside the lease's request. */
async function directTerminal(
  order: TtyOpenMessage,
  open: SessionOpenMessage,
  limits: WorkerJobLimits | null,
  env: Readonly<Record<string, string | undefined>>,
  events: TerminalEvents,
  facts?: EnforcementFacts,
  gatePrefix: readonly string[] | null = null,
): Promise<TerminalProcess> {
  const root = await realpath(open.root);
  const cwd = await realpath(path.resolve(root, order.cwd ?? '.'));
  if (!isInside(root, cwd)) throw new Error('the terminal’s folder is outside the session');
  const windows = process.platform === 'win32';
  const base: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined) base[name] = value;
  const scrubbed = new EnvPolicy().build(base);
  const shell = windows ? (scrubbed['ComSpec'] ?? 'cmd.exe') : (scrubbed['SHELL'] ?? '/bin/sh');
  const enforcer = await createEnforcer(
    limits,
    facts,
    gatePrefix === null ? null : { prefix: gatePrefix, leaseId: open.s },
  );
  started += 1;
  const job = enforcer.wrap(`tty-${String(process.pid)}-${String(started)}`, windows ? [shell] : [shell, '-i']);
  const [file, ...args] = job.argv;
  if (file === undefined) throw new Error('no shell to start');
  const child = spawn(file, args, {
    cwd,
    env: { ...scrubbed, TERM: 'dumb', COLUMNS: String(order.cols), LINES: String(order.rows) },
    detached: !windows,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  const decoder = new TextDecoder();
  const forward = (chunk: Buffer): void => {
    const text = decoder.decode(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), { stream: true });
    if (text !== '') events.data(text.replace(/\r?\n/g, '\r\n'));
  };
  child.stdout.on('data', forward);
  child.stderr.on('data', forward);
  child.stdin.on('error', () => {
    // The shell is gone; its exit follows.
  });
  child.once('close', (code) => {
    events.exit(code);
  });
  const signal = (name: NodeJS.Signals): void => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (child.pid !== undefined && !windows) process.kill(-child.pid, name);
      else child.kill(name);
    } catch {
      // Already gone.
    }
  };
  return {
    shell,
    write: (data) => {
      // A terminal sends CR for Enter; a shell on a pipe reads lines.
      child.stdin.write(data.replace(/\r(?!\n)/g, '\n'));
    },
    resize: () => {
      // No TTY on a pipe: nothing to resize.
    },
    close: () => {
      // An interactive shell ignores SIGTERM but exits on hangup, like a closed terminal; SIGKILL if it lingers.
      signal('SIGHUP');
      setTimeout(() => {
        signal('SIGKILL');
      }, HANGUP_GRACE_MS).unref();
    },
  };
}
