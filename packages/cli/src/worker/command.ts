/**
 * `cuck worker` (A3.1): this machine as a worker of a hub — tool-host as a service over one outbound connection.
 *
 *   cuck worker pair <code> --hub <url> [--name <name>] [--pin <sha256>]   make the device key, pair with a
 *                                                       one-time code; --pin: the app's certificate fingerprint
 *                                                       (Settings › Workers), checked now and on every connection
 *   cuck worker run --root <folder> [--root …] [--allow-bypass] [--allow-screen]   stay connected and serve
 *                                                       sessions (--allow-screen: the hub may take screenshots)
 *        [--rust-host <tool-host>]                      the Rust host serves the sessions (Job Objects on Windows;
 *                                                       ./rust-host.ts); this process keeps the socket
 *        [--lease-prefix '<gate> … {mem} … {id} --']     every Direct lease's commands run under this machine's own
 *                                                       memory gate instead of the worker's scopes
 *                                                       (CUCK_WORKER_LEASE_PREFIX; tool-host enforce/gate.ts)
 *   cuck worker status | forget
 *
 * Sessions may only open inside a `--root` folder (checked after resolving symlinks); everything else the hub asks
 * for is refused by the worker itself, whatever the hub's rules say. A session's folder can be synced from the hub
 * and collected back (./sync.ts, A3.5). The journal and the device key live in the
 * CLI's state and config folders (mode 0600).
 */
import { mkdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createNodeToolHost, type EnforcementFacts } from '../../../tool-host/src/node/index.ts';
import { createEnforcer, parseGatePrefix } from '../../../tool-host/src/node/enforce/index.ts';
import type { EnforcementReport } from '../../../tool-host/src/protocol/tools.ts';
import { PORT_FRAMES, TTY_FRAMES, type WorkerFrame13Type } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { WorkerSocket } from '../../../tool-host/src/wire/worker-mux.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../tool-host/src/policy/commands.ts';
import { sessionLimits, type SessionOpenMessage } from '../../../tool-host/src/protocol/worker.ts';
import { WorkerSide } from '../../../tool-host/src/wire/worker-side.ts';
import { PROJECT_DIR } from '../brand.ts';
import { say } from '../copy.ts';
import { EXIT, type ExitCode } from '../exit.ts';
import { cliPaths } from '../paths.ts';
import { connectUrl, dial, stayConnected, WorkerRefused } from './connection.ts';
import { loadIdentity, newIdentity, saveIdentity } from './identity.ts';
import { normalizePin, pinnedFetch } from './pin.ts';
import { fileJournal } from './journal.ts';
import { selfReport } from './report.ts';
import { releaseMain } from './release-command.ts';
import { sandboxHost } from './sandbox.ts';
import { laneHandler } from './lanes.ts';
import { portHandler } from './ports.ts';
import { screenHandler } from './screen.ts';
import { terminalHandler } from './terminals.ts';
import { transferHandler } from './sync.ts';
import { deviceTrees } from './trees.ts';
import {
  TREE_BASE_FRAMES,
  TREE_TRANSFER_FRAMES,
  type WorkerFrame15Type,
} from '../../../tool-host/src/protocol/worker-trees.ts';
import { rustHello, RustHostRelay } from './rust-host.ts';
import { WorkerRunner, type WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';

export interface WorkerIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly signal?: AbortSignal;
}

/** Whether `candidate` (resolved) is `root` or inside it. */
export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** The host factory for sessions: confined to the allowed roots, `bypass` only when the worker allows it. */
export function hostFactory(
  roots: readonly string[],
  allowBypass: boolean,
  env: Readonly<Record<string, string | undefined>>,
  sandboxes: WorkerSandboxes | null = null,
  /** The machine's enforcement facts (tests only; default: probed per session). */
  facts?: EnforcementFacts,
  /** The machine's own memory gate (`--lease-prefix`): every Direct command runs under it (enforce/gate.ts). */
  gatePrefix: readonly string[] | null = null,
) {
  return async (open: SessionOpenMessage) => {
    const resolved = await realpath(open.root);
    if (!roots.some((root) => isInside(root, resolved)))
      throw new Error(say('worker.rootRefused', { path: open.root }));
    // The lease's limits (A3.9): malformed ones refuse the session rather than run it uncapped.
    const limits = sessionLimits(open);
    if (limits === 'invalid') throw new Error(say('worker.limitsRefused'));
    if (open.placement === 'sandbox') {
      // No runner, or a folder outside its layout: the session is refused, never run directly instead.
      if (sandboxes === null) throw new Error(say('worker.noSandboxes'));
      // The container's caps stay inside the request: the largest profile that fits it, or no session.
      const profile = limits === null ? undefined : sandboxes.profileWithin(limits);
      if (profile === null) throw new Error(say('worker.noProfileFits'));
      return sandboxHost(open, resolved, sandboxes, allowBypass, profile);
    }
    return createNodeToolHost({
      root: resolved,
      env,
      // Direct: every command in its own scope (or under prlimit) at the lease's request; none for Full.
      enforce: {
        limits,
        ...(facts === undefined ? {} : { facts }),
        ...(gatePrefix === null ? {} : { gate: { prefix: gatePrefix, leaseId: open.s } }),
      },
      permissions: {
        mode: open.permissionMode,
        allowBypass,
        commands: new CommandPolicy({ allow: [], deny: DEFAULT_DENY_PATTERNS }),
      },
    });
  };
}

async function hostTools(root: string, env: Readonly<Record<string, string | undefined>>): Promise<readonly string[]> {
  const host = await createNodeToolHost({ root, env, permissions: { mode: 'plan' } });
  try {
    return host.hello().tools;
  } finally {
    await host.dispose();
  }
}

/**
 * `--trust <key>` as `--trust=<key>`: a release key is base64url, so one in 64 starts with `-`, and parseArgs refuses
 * an option value that looks like an option ("argument is ambiguous") unless it is attached.
 */
export function attachTrustKey(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const next = argv[index + 1];
    if (arg === '--trust' && next !== undefined) {
      out.push(`--trust=${next}`);
      index += 1;
    } else out.push(arg);
  }
  return out;
}

export async function workerMain(argv: readonly string[], io: WorkerIo): Promise<ExitCode> {
  // `--help` (or an option it does not know) is its usage on stderr, never node's "unexpected error" (overnight).
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout.write(`${say('worker.usage')}\n`);
    return EXIT.ok;
  }
  let parsed: ReturnType<typeof parseWorkerArgs>;
  try {
    parsed = parseWorkerArgs(argv);
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${say('worker.usage')}\n`);
    return EXIT.usage;
  }
  return runWorker(parsed, io);
}

function parseWorkerArgs(argv: readonly string[]) {
  return parseArgs({
    args: attachTrustKey(argv),
    allowPositionals: true,
    options: {
      hub: { type: 'string' },
      name: { type: 'string' },
      pin: { type: 'string' },
      root: { type: 'string', multiple: true },
      'allow-bypass': { type: 'boolean' },
      'allow-screen': { type: 'boolean' },
      'sandbox-config': { type: 'string' },
      'rust-host': { type: 'string' },
      trust: { type: 'string' },
      'install-dir': { type: 'string' },
      'lease-prefix': { type: 'string' },
      trees: { type: 'string' },
    },
  });
}

async function runWorker(parsed: ReturnType<typeof parseWorkerArgs>, io: WorkerIo): Promise<ExitCode> {
  const { values, positionals } = parsed;
  const paths = cliPaths(io.env);
  const dir = path.join(paths.configDir, 'worker');
  const [action, code] = positionals;
  const out = (line: string): void => void io.stdout.write(`${line}\n`);
  const err = (line: string): void => void io.stderr.write(`${line}\n`);
  switch (action) {
    case 'pair': {
      if (code === undefined || values.hub === undefined) {
        err(say('worker.usage'));
        return EXIT.usage;
      }
      const existing = await loadIdentity(dir);
      if (existing?.stored.machineId != null) {
        err(say('worker.alreadyPaired', { machineId: existing.stored.machineId }));
        return EXIT.failed;
      }
      const pin = values.pin === undefined ? undefined : normalizePin(values.pin);
      if (pin === null) {
        err(say('worker.badPin'));
        return EXIT.usage;
      }
      const identity = await newIdentity(values.hub);
      const report = selfReport({ ...(values.name === undefined ? {} : { name: values.name }), tools: [] });
      try {
        const { machineId, socket } = await dial({
          url: connectUrl(values.hub),
          identity,
          report,
          pairingCode: code,
          ...(pin === undefined ? {} : { pin }),
        });
        socket.close();
        await saveIdentity(dir, { ...identity.stored, machineId, ...(pin === undefined ? {} : { pin }) });
        out(say('worker.paired', { hub: values.hub, machineId }));
        return EXIT.ok;
      } catch (error) {
        err(say('worker.refused', { reason: error instanceof WorkerRefused ? error.reason : String(error) }));
        return EXIT.auth;
      }
    }
    case 'run': {
      const identity = await loadIdentity(dir);
      if (identity?.stored.machineId == null) {
        err(say('worker.notPaired'));
        return EXIT.auth;
      }
      const roots = await Promise.all((values.root ?? []).map((root) => realpath(path.resolve(root))));
      const first = roots[0];
      if (first === undefined) {
        err(say('worker.noRoot'));
        return EXIT.usage;
      }
      await mkdir(paths.stateDir, { recursive: true, mode: 0o700 });
      const rustBinary = values['rust-host'];
      if (rustBinary !== undefined && values['sandbox-config'] !== undefined) {
        err(say('worker.rustNoSandboxes'));
        return EXIT.usage;
      }
      let gatePrefix: readonly string[] | null;
      try {
        gatePrefix = parseGatePrefix(values['lease-prefix'] ?? io.env['CUCK_WORKER_LEASE_PREFIX']);
      } catch (error) {
        err(String(error instanceof Error ? error.message : error));
        return EXIT.usage;
      }
      if (gatePrefix !== null && (rustBinary !== undefined || values['sandbox-config'] !== undefined)) {
        err(say('worker.gateDirectOnly'));
        return EXIT.usage;
      }
      if (gatePrefix !== null) out(say('worker.externalGate', { prefix: gatePrefix.join(' ') }));
      const served =
        rustBinary === undefined
          ? await nodeSide(values, roots, io, paths.stateDir, identity.stored.hubUrl, gatePrefix, identity.stored.pin)
          : null;
      const rust =
        rustBinary === undefined
          ? null
          : await rustSide(path.resolve(rustBinary), roots, values['allow-bypass'] === true, io, paths.stateDir);
      const side = served ?? rust;
      if (side === null) return EXIT.failed;
      const report = selfReport({
        ...(values.name === undefined ? {} : { name: values.name }),
        tools: side.tools,
        sandboxes: side.sandboxes,
        frames: side.frames,
        enforcement: side.enforcement,
      });
      try {
        await stayConnected({
          url: connectUrl(identity.stored.hubUrl),
          identity,
          report,
          ...(identity.stored.pin === undefined ? {} : { pin: identity.stored.pin }),
          onSocket: (socket) => {
            side.attach(socket);
          },
          onState: (state, ms) => {
            out(
              state === 'connected'
                ? say('worker.connected', { hub: identity.stored.hubUrl, roots: roots.join(', ') })
                : say('worker.waiting', { ms: ms ?? 0 }),
            );
          },
          ...(side.signal === undefined ? {} : { signal: side.signal }),
        });
        return EXIT.ok;
      } catch (error) {
        err(say('worker.refused', { reason: error instanceof WorkerRefused ? error.reason : String(error) }));
        return EXIT.auth;
      } finally {
        await side.close();
      }
    }
    case 'status': {
      const identity = await loadIdentity(dir);
      if (identity?.stored.machineId == null) {
        out(say('worker.notPaired'));
        return EXIT.failed;
      }
      out(say('worker.status', { hub: identity.stored.hubUrl, machineId: identity.stored.machineId }));
      return EXIT.ok;
    }
    case 'install':
    case 'update':
      if (code === undefined) {
        err(say('worker.usage'));
        return EXIT.usage;
      }
      return releaseMain({
        action,
        release: code,
        trust: values.trust,
        configDir: paths.configDir,
        installDir: path.resolve(values['install-dir'] ?? path.join(paths.stateDir, 'worker', 'install')),
        out,
        err,
      });
    case 'forget':
      await rm(dir, { recursive: true, force: true });
      out(say('worker.forgotten'));
      return EXIT.ok;
    default:
      err(say('worker.usage'));
      return EXIT.usage;
  }
}

/** What `worker run` serves sessions with: the in-process Node host, or the Rust host's worker side. */
interface ServedSide {
  readonly tools: readonly string[];
  readonly sandboxes: boolean;
  readonly frames: readonly (WorkerFrame13Type | WorkerFrame15Type)[];
  /** How firmly this machine holds a Direct lease to its request (the board's badges; A3.9). */
  readonly enforcement: EnforcementReport | null;
  /** Aborted when serving must stop (the caller's signal, or the Rust host ending). */
  readonly signal: AbortSignal | undefined;
  attach(socket: WorkerSocket): void;
  close(): Promise<void>;
}

interface RunValues {
  readonly root?: string[] | undefined;
  readonly 'allow-bypass'?: boolean | undefined;
  readonly 'allow-screen'?: boolean | undefined;
  readonly 'sandbox-config'?: string | undefined;
  /** This device's working-trees folder (protocol 1.5); default `<first root>/<data folder>/trees`. */
  readonly trees?: string | undefined;
}

async function nodeSide(
  values: RunValues,
  roots: readonly string[],
  io: WorkerIo,
  stateDir: string,
  hubUrl: string,
  gatePrefix: readonly string[] | null = null,
  pin?: string,
): Promise<ServedSide> {
  // A pinned hub (L.18): its transfers go over the same pinned certificate as its socket.
  const pinned = pin === undefined ? {} : { fetch: pinnedFetch(pin) };
  const journal = await fileJournal(path.join(stateDir, 'worker-journal.jsonl'));
  // Sandbox placement (A3.6): the runner's configuration names the engine socket and its project root.
  const config = values['sandbox-config'];
  const sandboxes = config === undefined ? null : await WorkerRunner.start(path.resolve(config));
  // Working trees (protocol 1.5, ./trees.ts): clones of project branches in this device's trees folder, inside a root
  // by default so a session leased on a root can work in them.
  const trees = await deviceTrees({
    treesRoot: path.resolve(values.trees ?? path.join(roots[0] ?? '.', PROJECT_DIR, 'trees')),
    hubUrl,
    env: io.env,
    ...pinned,
  });
  io.stdout.write(
    `${say('worker.treesFolder', { folder: values.trees ?? path.join(roots[0] ?? '.', PROJECT_DIR, 'trees') })}\n`,
  );
  const side = await WorkerSide.start({
    trees,
    journal,
    createHost: hostFactory(roots, values['allow-bypass'] === true, io.env, sandboxes, undefined, gatePrefix),
    // Sync and collect (A3.5): git to and from the hub this machine paired with, over its HTTPS.
    onTransfer: transferHandler({ roots, hubUrl, env: io.env, sandboxes, dataFolder: PROJECT_DIR, ...pinned }),
    // Lanes on workers (A3.13) over the same HTTPS; screenshots (A3.23) only when this machine's person allows.
    onLane: laneHandler({ roots, hubUrl, env: io.env, sandboxes, dataFolder: PROJECT_DIR, ...pinned }),
    onScreen: screenHandler({ allow: values['allow-screen'] === true, env: io.env }),
    // Game servers in this machine's sandboxes (A2c.4): forwards into a sandbox session's own container only.
    ...(sandboxes === null ? {} : { onPort: portHandler(sandboxes) }),
    // Terminals (A3.6): in a sandbox session's container, or on this machine inside a Direct lease's request.
    onTerminal: terminalHandler(sandboxes, io.env, undefined, gatePrefix),
  });
  return {
    tools: await hostTools(roots[0] ?? '.', io.env),
    sandboxes: sandboxes !== null,
    frames: [
      'lane.clone',
      'lane.push',
      ...(values['allow-screen'] === true ? (['screen.capture'] as const) : []),
      ...(sandboxes === null ? [] : PORT_FRAMES),
      ...TTY_FRAMES,
      ...TREE_BASE_FRAMES,
      ...TREE_TRANSFER_FRAMES,
    ],
    // Under a gate: memory `hard` (the gate's cap), cpu and pids not capped by us (enforce/gate.ts).
    enforcement: (await createEnforcer(null, undefined, gatePrefix === null ? null : { prefix: gatePrefix })).report,
    signal: io.signal,
    attach: (socket) => {
      side.attach(socket);
    },
    close: async () => {
      await side.close();
      await journal.close();
      sandboxes?.close();
    },
  };
}

async function rustSide(
  binary: string,
  roots: readonly string[],
  allowBypass: boolean,
  io: WorkerIo,
  stateDir: string,
): Promise<ServedSide | null> {
  const options = {
    binary,
    roots,
    allowBypass,
    journal: path.join(stateDir, 'worker-journal-rust.jsonl'),
    env: io.env,
    log: (line: string) => void io.stderr.write(`${line}\n`),
  };
  let hello;
  try {
    hello = await rustHello(options, roots[0] ?? '.');
  } catch (error) {
    io.stderr.write(`${say('worker.rustHostFailed', { reason: String(error) })}\n`);
    return null;
  }
  const relay = new RustHostRelay(options);
  // The Rust side ending ends this process's serving too: nothing would answer the hub's sessions.
  const stop = new AbortController();
  io.signal?.addEventListener(
    'abort',
    () => {
      stop.abort();
    },
    { once: true },
  );
  void relay.exited.then(() => {
    stop.abort();
  });
  return {
    tools: hello.tools,
    sandboxes: false,
    frames: [],
    enforcement: hello.enforcement,
    signal: stop.signal,
    attach: (socket) => {
      relay.attach(socket);
    },
    close: () => relay.close(),
  };
}
