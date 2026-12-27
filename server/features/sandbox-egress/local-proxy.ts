/**
 * The project's egress proxy on THIS machine (2026-11-29, the browser tools). In this app a session's commands run in
 * the local sandbox (bubblewrap, ../sessions/local-sandbox.ts), not in a runner's container, so no runner proxy stands
 * between them and the internet. This runs the SAME proxy (runner/src/egress/proxy.ts) in this process: one listener
 * per project, on a Unix socket in a short folder of this machine's own (`<base>/<hash>/egress.sock`), which the
 * project's session sandboxes get bound in read-only (a Unix socket crosses a network namespace; the proxy's own
 * refusals — private addresses, loopback, this app — hold whatever the policy says).
 *
 *  - The agent's browser (`browser_*`, `screenshot_page`) sends every request of a page that is not loopback here
 *    (../../../packages/agent-runtime/src/tools/browser/core.ts), in every session mode.
 *  - In a sandbox WITHOUT the internet, the agent's own commands reach it too, when the project's network is on: a
 *    relay inside the namespace (`COMMAND_RELAY`) listens on its 127.0.0.1:3128 and the command gets `HTTP_PROXY` and
 *    `HTTPS_PROXY` (npm, pip and curl read them). That makes the Internet tab's setting the way such a sandbox installs
 *    packages. A sandbox WITH the internet uses this machine's network directly, as before.
 *
 * The policy (`localEgressPolicy`): the project's network setting cut by its blocks (./policy.ts), plus the page-asset
 * hosts (GET and HEAD only) unless the project switched them off. Nothing in it: no policy, every request refused.
 * Every request lands in the project's Internet log (./store.ts › record), as a runner's would, as `runner_id` local.
 *
 * Each session also gets a run folder of its own here (`<base>/s/<hash>`), bound in writable: the browser's session
 * socket lives there, off the project folder (which may be a network share) and short enough for a socket path.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PAGE_ASSET_HOSTS } from '../../../src/api/contract/index.ts';
import {
  MAX_PATTERNS,
  parsePolicy,
  type EgressPolicy,
  type EgressPolicyInput,
} from '../../../runner/src/egress/policy.ts';
import { EgressProxy, type ProxyDeps } from '../../../runner/src/egress/proxy.ts';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { OpenProject } from '../code/workspace.ts';
import { governedEgressOf, projectEgressPolicy } from './policy.ts';
import { record } from './store.ts';

/** The `runner_id` this machine's own proxy writes its log lines under. */
export const LOCAL_RUNNER_ID = 'local';
const SOCKET = 'egress.sock';
const RELAY = 'relay.mjs';
const FLUSH_MS = 500;
const FLUSH_AT = 50;

/** Where one project's proxy is, as a sandbox sees it (the same paths: the folder is bound in where it is). */
export interface LocalEgressPlace {
  /** Bound read-only into the project's sandboxes. */
  readonly dir: string;
  readonly socket: string;
  /** The command relay (`node <relay> <socket> <port> -- <command…>`). */
  readonly relay: string;
  /** Whether anything may leave at all (a policy is set); false: every request is refused. */
  readonly open: boolean;
  /** Whether the project's own network is on (`registries` or `custom`): what the command relay is for. */
  readonly networkOn: boolean;
}

/**
 * The relay run INSIDE a sandbox without the internet, before a command (plain JavaScript run by this Node): a
 * listener on the namespace's 127.0.0.1:<port>, each connection spliced onto the proxy's socket, then the command with
 * the namespace's stdio; it exits as the command does. A listener it cannot open never stops the command.
 */
export const COMMAND_RELAY = String.raw`import { spawn } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { constants } from 'node:os';
const [socketPath, port, separator, command, ...args] = process.argv.slice(2);
if (separator !== '--' || command === undefined) { process.stderr.write('usage: relay.mjs <socket> <port> -- <command…>\n'); process.exit(2); }
const server = createServer((inside) => {
  const out = connect(socketPath);
  inside.pipe(out);
  out.pipe(inside);
  const close = () => { inside.destroy(); out.destroy(); };
  for (const side of [inside, out]) { side.on('error', close); side.on('close', close); }
});
await new Promise((resolve) => { server.once('error', resolve); server.listen(Number(port), '127.0.0.1', resolve); });
server.unref();
const child = spawn(command, args, { stdio: 'inherit' });
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('error', (error) => { process.stderr.write('cannot start ' + command + ': ' + error.message + '\n'); process.exit(127); });
child.on('exit', (code, signal) => process.exit(code ?? 128 + (signal === null ? 0 : constants.signals[signal] ?? 0)));
`;

/** The project's policy on this machine's proxy: its network setting and blocks, plus the page-asset hosts. */
export async function localEgressPolicy(
  services: AppServices,
  project: Pick<OpenProject, 'id' | 'place' | 'settings'>,
): Promise<EgressPolicy | null> {
  const assets: readonly string[] = project.settings.networkAssets ? PAGE_ASSET_HOSTS : [];
  const own = await projectEgressPolicy(services, project);
  let input: EgressPolicyInput | undefined;
  if (own !== undefined) input = { ...own, assets };
  else if (assets.length > 0) {
    // The network is off: only the asset hosts, and the project's block list and blocks still win over them.
    const governed = await governedEgressOf(services, project);
    input = {
      allow: [],
      assets,
      block: [...new Set([...project.settings.networkBlock, ...governed.hosts])].slice(0, MAX_PATTERNS),
      routes: [],
      canaries: [],
    };
  }
  return input === undefined ? null : parsePolicy(input, 'local egress');
}

/** A short base folder (a Unix socket's path is at most 107 bytes): /tmp when the temp folder is deep. */
function baseDir(): string {
  const temp = tmpdir();
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : 'user';
  return path.join(temp.length > 40 && existsSync('/tmp') ? '/tmp' : temp, `cc-egress-${uid}`);
}

const hashOf = (text: string, length: number): string =>
  createHash('sha256').update(text).digest('hex').slice(0, length);

export class LocalEgress {
  readonly #services: AppServices;
  readonly #proxy: EgressProxy;
  readonly #base: string;
  readonly #queue: EgressLogEntry[] = [];
  /** Each project's policy as last set (a listener is re-pointed only when it changed: a re-open would clear a closed one). */
  readonly #policies = new Map<string, string>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #ready: Promise<void> | null = null;
  /** The folders this instance made (removed at close; another app on this machine may share the base folder). */
  readonly #made = new Set<string>();

  constructor(
    services: AppServices,
    options: {
      readonly base?: string;
      /** A test's own proxy class over the same deps (a mutant of one check). */
      readonly makeProxy?: (deps: ProxyDeps) => EgressProxy;
    } = {},
  ) {
    this.#services = services;
    this.#base = options.base ?? baseDir();
    const deps: ProxyDeps = {
      settings: { denyHosts: [], routes: {} },
      record: (entry) => {
        this.#enqueue(entry);
      },
    };
    this.#proxy = options.makeProxy?.(deps) ?? new EgressProxy(deps);
  }

  /** The proxy itself (a test reads its listeners). */
  get proxy(): EgressProxy {
    return this.#proxy;
  }

  /** The project's place, its listener open with the project's CURRENT policy (re-read at every call). */
  async ensure(project: Pick<OpenProject, 'id' | 'place' | 'settings'>): Promise<LocalEgressPlace> {
    await this.#prepare();
    const dir = path.join(this.#base, hashOf(project.id, 16));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    this.#made.add(dir);
    const socket = path.join(dir, SOCKET);
    const relay = path.join(dir, RELAY);
    if (!existsSync(relay)) await writeFile(relay, COMMAND_RELAY, { mode: 0o600 });
    const policy = await localEgressPolicy(this.#services, project);
    const key = JSON.stringify(policy);
    if (!this.#proxy.has(project.id) || this.#policies.get(project.id) !== key) {
      await this.#proxy.open(project.id, socket, { sandboxId: LOCAL_RUNNER_ID, projectId: project.id }, policy);
      this.#policies.set(project.id, key);
    }
    return { dir, socket, relay, open: policy !== null, networkOn: project.settings.network !== 'off' };
  }

  /** A session's own run folder (made, writable in its sandbox). */
  async sessionDir(sessionId: string): Promise<string> {
    await this.#prepare();
    const dir = path.join(this.#base, 's', hashOf(sessionId, 16));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    this.#made.add(dir);
    return dir;
  }

  async close(): Promise<void> {
    this.#policies.clear();
    await this.#proxy.closeAll();
    await this.flush();
    await Promise.all([...this.#made].map((dir) => rm(dir, { recursive: true, force: true })));
    this.#made.clear();
  }

  /** Writes the queued log lines now (also on a timer, and every FLUSH_AT lines); resolves once they are written. */
  async flush(): Promise<void> {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    const entries = this.#queue.splice(0, this.#queue.length);
    if (entries.length === 0) return;
    await record(this.#services, LOCAL_RUNNER_ID, { entries, dropped: 0 }).catch((error: unknown) => {
      this.#services.log.error({ err: error, lines: entries.length }, 'local egress: could not record');
    });
  }

  #enqueue(entry: EgressLogEntry): void {
    this.#queue.push(entry);
    if (this.#queue.length >= FLUSH_AT) void this.flush();
    else
      this.#timer ??= setTimeout(() => {
        this.#timer = null;
        void this.flush();
      }, FLUSH_MS);
  }

  #prepare(): Promise<void> {
    this.#ready ??= (async () => {
      await mkdir(this.#base, { recursive: true, mode: 0o700 });
      await chmod(this.#base, 0o700);
      await mkdir(path.join(this.#base, 's'), { recursive: true, mode: 0o700 });
    })();
    return this.#ready;
  }
}

const instances = new WeakMap<AppServices, LocalEgress>();

/**
 * This app's local egress proxy, or null where it has none: not Linux (no local sandbox there), or the egress log
 * module is not running (nothing would record it).
 */
export function localEgressOf(services: AppServices): LocalEgress | null {
  if (process.platform !== 'linux' || !moduleRuns(services, 'sandbox-egress')) return null;
  let egress = instances.get(services);
  if (egress === undefined) {
    egress = new LocalEgress(services);
    instances.set(services, egress);
  }
  return egress;
}

/** A test's own instance (its own base folder and proxy deps) for `services`. */
export function setLocalEgress(services: AppServices, egress: LocalEgress): void {
  instances.set(services, egress);
}
