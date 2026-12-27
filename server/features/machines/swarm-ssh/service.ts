/**
 * SSH everywhere in the swarm (2026-11-25): a command the agent runs on one of the person's machines (A) gets
 * `ssh <machine>`, `scp` and `rsync` to the person's other machines by name, and nothing of the person's own ~/.ssh
 * is read or written on A. For each such command (`prepare`):
 *
 *  1. a new ed25519 key pair is made here for that command alone;
 *  2. every machine the command names after ssh/scp/rsync/sftp/git (./config.ts › mentionedHosts) gets the public
 *     half in its account's authorized_keys, marked with the command's id and an end time (`expiry-time` where its
 *     sshd reads it), through that machine's own road and at the person's level on it: Direct as its account, `root@`
 *     only with Full there. Its host keys come back with it (an SSH machine's pinned key is used as pinned);
 *  3. the ssh_config (both variants, ./config.ts), the known hosts, the key and the relay's token are bundled, and the
 *     command is wrapped (./scripts.ts) to set them up in a temporary folder on A and remove it when it exits;
 *  4. `cleanup` (always, when the command's lease ends) removes the marked line from every target and ends the token.
 *
 * A command that uses no SSH is passed through untouched (`usesSsh`). A target that cannot be prepared (no road, no
 * level, no folder to lease it in) is left out with a note the command's answer carries, never a silent failure.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { brand } from '../../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../../brand/derive.ts';
import type { MachineView } from '../../../../packages/agent-runtime/src/tools/machines/index.ts';
import { machineAliases } from '../../../../packages/agent-runtime/src/tools/machines/resolve.ts';
import type { CmdRunOutput } from '../../../../packages/tool-host/src/protocol/tools.ts';
import type { MachineCommands } from '../commands.ts';
import type { MachinesDb } from '../repo.ts';
import type { Actor, MachinesService } from '../service.ts';
import { knownHosts, mentionedHosts, swarmSshConfig, usesSsh, type ProxyRoad, type SwarmHost } from './config.ts';
import type { SshProxyTokens, SshTarget } from './proxy.ts';
import {
  AUTHORIZE_SCRIPT,
  REVOKE_SCRIPT,
  bundleText,
  expiryTime,
  parseAuthorized,
  readsExpiry,
  wrapCommand,
  type Authorized,
} from './scripts.ts';

// ssh2 is CommonJS and Node's ESM loader cannot see its `utils` export by name (it can see `Client`), so a named
// import crashed the real engine at boot while the transformed unit tests passed. Load it through require instead.
const { utils: ssh2Utils } = createRequire(import.meta.url)('ssh2') as typeof import('ssh2');

/** The CLI's command on the person's machines (the brand's), which serves `ssh-proxy`. */
const CLI = cliNamesOf(brand.app).command;

/** How long past the command's own timeout a key stays authorized (the cleanup removes it sooner). */
const KEY_GRACE_MS = 5 * 60_000;
const SCRIPT_TIMEOUT_MS = 30_000;

export interface SwarmSshDeps {
  readonly machines: MachinesService;
  readonly commands: MachineCommands;
  readonly db: MachinesDb;
  readonly tokens: SshProxyTokens;
  /** The worker gateway as a relay road (null: not serving, so the config names LAN addresses only). */
  readonly road: () => Omit<ProxyRoad, 'cli'> | null;
  readonly now: () => Date;
  /** A new key pair (tests may fix it). */
  readonly newKey?: (comment: string) => { readonly private: string; readonly public: string };
}

/** What a command becomes once the swarm's SSH is set up for it. */
export interface PreparedCommand {
  readonly command: string;
  /** The bundle, for a road that takes stdin (the tool road); absent: it rides the command. */
  readonly stdin?: string;
  /** Machines whose key is authorized for it, and what could not be set up. */
  readonly authorized: readonly string[];
  readonly notes: readonly string[];
  cleanup(): Promise<void>;
}

/** One target's set-up, and how to undo it. */
interface Prepared {
  readonly host: SwarmHost;
  readonly target: SshTarget | null;
  undo(): Promise<void>;
}

const newEd25519 = (comment: string): { readonly private: string; readonly public: string } => {
  const pair = ssh2Utils.generateKeyPairSync('ed25519', { comment });
  return { private: pair.private, public: pair.public };
};

export class SwarmSsh {
  readonly #deps: SwarmSshDeps;

  constructor(deps: SwarmSshDeps) {
    this.#deps = deps;
  }

  /**
   * Sets up the swarm's SSH for `command` on `runOn`, among `visible` (the person's machines). `stdin`: the road runs
   * the command with stdin (the bundle goes there); else the bundle rides the command line (a shell road).
   */
  async prepare(
    actor: Actor,
    runOn: MachineView,
    visible: readonly MachineView[],
    command: string,
    options: { readonly stdin: boolean; readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<PreparedCommand | null> {
    if (!usesSsh(command)) return null;
    const others = visible.filter((machine) => machine.machineId !== runOn.machineId && machine.workerEnabled);
    const candidates: SwarmHost[] = others.map((machine) => ({
      machineId: machine.machineId,
      aliases: machineAliases(machine),
      address: machine.addresses?.[0] ?? null,
      port: 22,
      user: null,
      hostKeys: [],
    }));
    const wanted = mentionedHosts(command, candidates);
    if (wanted.length === 0) return null;
    const id = randomUUID().slice(0, 18);
    const endsAt = new Date(this.#deps.now().getTime() + (options.timeoutMs ?? 120_000) + KEY_GRACE_MS);
    const key = (this.#deps.newKey ?? newEd25519)(`cuck-swarm-${id}`);
    const notes: string[] = [];
    const prepared: Prepared[] = [];
    for (const host of wanted) {
      const machine = others.find((entry) => entry.machineId === host.machineId);
      if (machine === undefined) continue;
      const asRoot = new RegExp(`\\broot@(${host.aliases.map(escape).join('|')})\\b`, 'i').test(command);
      try {
        prepared.push(await this.#authorize(actor, machine, host, key.public, id, endsAt, asRoot, options.signal));
      } catch (error) {
        notes.push(
          `${machine.displayName ?? machine.name}: not set up for ssh (${error instanceof Error ? error.message : String(error)})`,
        );
      }
    }
    const hosts = prepared.map((entry) => entry.host);
    const targets = new Map(
      prepared.flatMap((entry) => (entry.target === null ? [] : [[entry.host.machineId, entry.target] as const])),
    );
    const grant = this.#deps.tokens.issue(targets, endsAt.getTime());
    const road = this.#deps.road();
    const config = swarmSshConfig(hosts, road === null ? null : { ...road, cli: '@CUCK@' });
    const bundle = bundleText({
      key: key.private,
      knownHosts: knownHosts(hosts),
      configProxy: road === null ? '' : config.proxy,
      configDirect: config.direct,
      token: grant.token,
    });
    let cleaned = false;
    return {
      command: wrapCommand(command, options.stdin ? { cli: CLI } : { bundle, cli: CLI }),
      ...(options.stdin ? { stdin: bundle } : {}),
      authorized: hosts.map((host) => host.machineId),
      notes,
      cleanup: async () => {
        if (cleaned) return;
        cleaned = true;
        grant.revoke();
        await Promise.all(prepared.map((entry) => entry.undo().catch(() => undefined)));
      },
    };
  }

  /** Adds the key on one target (its road, the person's level), answering its config entry and how to undo it. */
  async #authorize(
    actor: Actor,
    machine: MachineView,
    host: SwarmHost,
    publicKey: string,
    id: string,
    endsAt: Date,
    asRoot: boolean,
    signal: AbortSignal | undefined,
  ): Promise<Prepared> {
    if (asRoot && machine.level !== 'full') throw new Error(`root@ needs Full there; you hold ${machine.level}`);
    if (machine.level === 'none' || machine.level === 'sandbox')
      throw new Error(`ssh into it needs Direct; you hold ${machine.level}`);
    const ssh = await this.#deps.machines.ssh?.record(machine.machineId);
    const env = (expiry: boolean): Record<string, string> => ({
      CC_PUB: publicKey.trim().split(/\s+/).slice(0, 2).join(' '),
      CC_ID: id,
      CC_END: String(Math.floor(endsAt.getTime() / 1000)),
      CC_EXP: expiry ? expiryTime(endsAt) : '',
      CC_AS: asRoot ? 'root' : '',
      CC_SELF: AUTHORIZE_SCRIPT,
    });
    const runScript = await this.#scriptRoad(actor, machine, ssh?.folder ?? null, signal);
    // The target's OpenSSH is asked first, so an sshd older than 8.2 never gets a line it would reject.
    const version = await runScript('ssh -V 2>&1 || true', {});
    const expiry = readsExpiry(/OpenSSH_(\d+\.\d+)/.exec(version)?.[1] ?? null);
    let answer: Authorized;
    try {
      answer = parseAuthorized(await runScript(AUTHORIZE_SCRIPT, env(expiry)));
    } catch (error) {
      await runScript(REVOKE_SCRIPT, { CC_ID: id, CC_AS: asRoot ? 'root' : '', CC_SELF: REVOKE_SCRIPT }).catch(
        () => '',
      );
      throw error;
    }
    const hostKeys = ssh !== undefined && ssh !== null ? [`${ssh.hostKey.type} ${ssh.hostKey.blob}`] : answer.hostKeys;
    const address = ssh !== undefined && ssh !== null ? ssh.host : host.address;
    const port = ssh !== undefined && ssh !== null ? ssh.port : answer.port;
    return {
      host: { ...host, address, port, user: asRoot ? 'root' : answer.user, hostKeys },
      target: address === null ? null : { host: address, port },
      undo: async () => {
        await runScript(REVOKE_SCRIPT, { CC_ID: id, CC_AS: asRoot ? 'root' : '', CC_SELF: REVOKE_SCRIPT });
      },
    };
  }

  /** How a short script runs on a target: its tool road in a Direct lease, or its shell road (Full). */
  async #scriptRoad(
    actor: Actor,
    machine: MachineView,
    sshFolder: string | null,
    signal: AbortSignal | undefined,
  ): Promise<(script: string, env: Readonly<Record<string, string>>) => Promise<string>> {
    if (machine.modes.includes('tools')) {
      const root = sshFolder ?? (await this.#lastRoot(machine.machineId));
      if (root === null)
        throw new Error('this app knows no folder on it to lease (run something there with a folder first)');
      return async (script, env) => {
        const opened = await this.#deps.commands.openHost(
          actor,
          machine.machineId,
          { level: 'direct', root, purpose: 'swarm ssh: authorized_keys' },
          signal,
        );
        try {
          const result = await opened.host.call(
            { id: randomUUID(), tool: 'cmd.run', input: { command: script, env, timeoutMs: SCRIPT_TIMEOUT_MS } },
            signal === undefined ? {} : { signal },
          );
          if (!result.ok) throw new Error(result.error.message);
          const output = result.output as CmdRunOutput;
          if (output.exitCode !== 0)
            throw new Error((output.stderr || output.stdout).trim().slice(0, 300) || 'it failed');
          return output.stdout;
        } finally {
          await opened.close();
        }
      };
    }
    if (machine.modes.includes('shell') && machine.level === 'full')
      return async (script, env) => {
        const exports = Object.entries(env)
          .map(([name, value]) => `${name}=${quote(value)}; export ${name}`)
          .join('\n');
        const result = await this.#deps.commands.shellCommand(actor, machine.machineId, `${exports}\n${script}`, {
          timeoutMs: SCRIPT_TIMEOUT_MS,
          ...(signal === undefined ? {} : { signal }),
        });
        if (!result.ran || result.exitCode !== 0) throw new Error(result.error ?? result.output.trim().slice(0, 300));
        return result.output;
      };
    throw new Error('this app has no road to it that could add a key');
  }

  /** The folder of the newest lease on a machine (a folder its worker serves). */
  async #lastRoot(machineId: string): Promise<string | null> {
    const row = await this.#deps.db
      .selectFrom('machine_leases')
      .select('root')
      .where('machine_id', '=', machineId)
      .where('root', '!=', '')
      .orderBy('started_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.root ?? null;
  }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;
