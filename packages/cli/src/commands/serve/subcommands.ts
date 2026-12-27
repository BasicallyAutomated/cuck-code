/**
 * `cuck serve status|pair|machines|ceiling|accept-workers|password|remote-changes` (L.16): changes to the RUNNING
 * engine, for use over SSH. Each reads the app folder's attach file (./control.ts), so it works with or without a
 * window, and the engine's own checks apply (the same routes the LAN page and the desktop app call). Never boots an
 * engine.
 *
 * The LAN swarm (L.23): `status` also lists the boxes this app is linked to; `--peer <box>` reaches one of them
 * through this engine: `status` and `machines` read it, `ceiling` and `accept-workers` change it, which that box does
 * only when it allows changes from paired boxes (its own `remote-changes on`; off by default).
 */
import type { MachineAccessLevel, MachineEntry } from '../../../../../src/api/contract/machines.ts';
import type { SwarmInstance, SwarmRemoteStatus, SwarmStatus } from '../../../../../src/api/contract/swarm.ts';
import { CliError, EXIT, type ExitCode } from '../../exit.ts';
import { Control, reachEngine, type ControlSeams } from './control.ts';
import { sayServe } from './copy.ts';
import { lanLines } from './lan.ts';

/**
 * What a subcommand reads and writes: `MainIo`'s part it uses, named here so this file never imports ../../main.ts
 * (which loads the interactive UI's .tsx; the server's proof drives these subcommands without it).
 */
export interface SubcommandIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
}

export const SUBCOMMANDS = [
  'status',
  'pair',
  'machines',
  'ceiling',
  'accept-workers',
  'password',
  'remote-changes',
] as const;
/** The subcommands `--peer <box>` takes: two reads and two changes the box decides by its own rule. */
const PEER_SUBCOMMANDS: readonly Subcommand[] = ['status', 'machines', 'ceiling', 'accept-workers'];
export type Subcommand = (typeof SUBCOMMANDS)[number];
export const isSubcommand = (word: string | undefined): word is Subcommand => SUBCOMMANDS.includes(word as Subcommand);

const LEVELS: readonly MachineAccessLevel[] = ['none', 'sandbox', 'direct', 'full'];
const usage = (message: string): CliError => new CliError(EXIT.usage, message);

/** Reads all of stdin as text (the password never travels on a command line). */
async function readStdin(stdin: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}
export const trimPassword = (text: string): string => text.replace(/\r?\n$/, '');
export { readStdin };

function machineState(machine: MachineEntry): string {
  if (!machine.workerEnabled) return sayServe('machines.disabled');
  return machine.online ? sayServe('machines.online') : sayServe('machines.offline');
}

function findMachine(machines: readonly MachineEntry[], wanted: string): MachineEntry {
  const byId = machines.find((m) => m.id === wanted);
  if (byId !== undefined) return byId;
  const named = machines.filter((m) => m.name === wanted);
  if (named.length > 1) throw usage(sayServe('ceiling.ambiguous', { machine: wanted }));
  const only = named[0];
  if (only === undefined) throw usage(sayServe('ceiling.unknownMachine', { machine: wanted }));
  return only;
}

/** The linked box `wanted` names (its instance id, or its name when only one has it). */
function findPeer(instances: readonly SwarmInstance[], wanted: string): SwarmInstance {
  const linked = instances.filter((instance) => instance.linked);
  const byId = linked.find((instance) => instance.instanceId === wanted);
  if (byId !== undefined) return byId;
  const named = linked.filter((instance) => instance.name === wanted);
  if (named.length > 1) throw usage(sayServe('peer.ambiguous', { peer: wanted }));
  const only = named[0];
  if (only === undefined) throw new CliError(EXIT.failed, sayServe('peer.unknown', { peer: wanted }));
  return only;
}

/** The lines `status` adds for the LAN swarm: the boxes this app is linked to, who may use this one, its rule. */
export function swarmLines(swarm: SwarmStatus): readonly string[] {
  const linked = swarm.instances.filter((instance) => instance.linked);
  const lines =
    linked.length === 0
      ? [sayServe('status.swarmNone')]
      : [
          sayServe('status.swarmHeader', { count: linked.length }),
          ...linked.map((instance) =>
            sayServe('status.swarmRow', {
              name: instance.name,
              instanceId: instance.instanceId,
              state: instance.online ? sayServe('status.swarmOnline') : sayServe('status.swarmOffline'),
              url: instance.url ?? '-',
            }),
          ),
        ];
  if (swarm.peers.length > 0) lines.push(sayServe('status.swarmPeers', { count: swarm.peers.length }));
  lines.push(sayServe(swarm.remoteChanges.allowed ? 'status.remoteChangesOn' : 'status.remoteChangesOff'));
  return lines;
}

/** `--peer <box>` taken out of the arguments (undefined: none given). */
function takePeer(args: readonly string[]): { readonly peer: string | undefined; readonly rest: string[] } {
  const at = args.indexOf('--peer');
  if (at === -1) return { peer: undefined, rest: [...args] };
  const peer = args[at + 1];
  if (peer === undefined || peer.startsWith('--')) throw usage(sayServe('errors.needsValue', { flag: '--peer' }));
  return { peer, rest: [...args.slice(0, at), ...args.slice(at + 2)] };
}

export interface SubcommandDeps extends ControlSeams {
  readonly dir?: string;
}

export async function runSubcommand(
  name: Subcommand,
  rest: readonly string[],
  io: SubcommandIo,
  deps: SubcommandDeps = {},
): Promise<ExitCode> {
  const json = rest.includes('--json');
  const { peer, rest: args } = takePeer(rest.filter((arg) => arg !== '--json'));
  if (peer !== undefined && !PEER_SUBCOMMANDS.includes(name)) throw usage(sayServe('peer.readOnly', { peer }));
  const out = (text: string): void => {
    io.stdout.write(`${text}\n`);
  };
  const say = (value: unknown, lines: readonly string[]): void => {
    if (json) out(JSON.stringify(value));
    else for (const line of lines) out(line);
  };
  const warn = (warnings: readonly string[]): void => {
    if (!warnings.includes('no-password')) return;
    if (!json) io.stderr.write(`${sayServe('lan.noPassword')}\n`);
  };
  // Usage mistakes are answered before the engine is looked for.
  let ceilingArgs: { machine: string; level: MachineAccessLevel } | undefined;
  let acceptArg: boolean | undefined;
  let passwordNone = false;
  let remoteChangesArg: boolean | undefined;
  if (name === 'ceiling') {
    const [machine, level, ...extra] = args;
    if (machine === undefined || level === undefined || extra.length > 0) {
      throw usage(sayServe('errors.usage', { usage: sayServe('usage.ceiling') }));
    }
    if (!LEVELS.includes(level as MachineAccessLevel)) throw usage(sayServe('ceiling.badLevel', { level }));
    ceilingArgs = { machine, level: level as MachineAccessLevel };
  } else if (name === 'accept-workers') {
    if (args.length !== 1 || (args[0] !== 'on' && args[0] !== 'off')) {
      throw usage(sayServe('errors.usage', { usage: sayServe('usage.acceptWorkers') }));
    }
    acceptArg = args[0] === 'on';
  } else if (name === 'password') {
    if (args.some((arg) => arg !== '--none'))
      throw usage(sayServe('errors.usage', { usage: sayServe('usage.password') }));
    passwordNone = args.includes('--none');
  } else if (name === 'remote-changes') {
    if (args.length !== 1 || (args[0] !== 'on' && args[0] !== 'off')) {
      throw usage(sayServe('errors.usage', { usage: sayServe('usage.remoteChanges') }));
    }
    remoteChangesArg = args[0] === 'on';
  } else if (args.length > 0) {
    throw usage(sayServe('errors.unknownFlag', { flag: args[0] ?? '' }));
  }

  const reached = await reachEngine(io.env, deps.dir);
  const control = new Control(reached, deps);

  // Another box on the LAN swarm, reached through this engine's link to it (its device key, its pinned certificate).
  if (peer !== undefined) {
    const box = findPeer((await control.swarm()).body.instances, peer);
    if (name === 'ceiling' || name === 'accept-workers') {
      let changed: SwarmRemoteStatus;
      let what: string;
      if (name === 'ceiling') {
        if (ceilingArgs === undefined) throw usage(sayServe('errors.usage', { usage: sayServe('usage.ceiling') }));
        const target = findMachine((await control.remote(box.instanceId)).body.machines, ceilingArgs.machine);
        changed = (
          await control.changeRemote(box.instanceId, {
            kind: 'ceiling',
            machineId: target.id,
            ceiling: ceilingArgs.level,
          })
        ).body;
        what = sayServe('peer.ceilingWhat', { machine: target.name, ceiling: ceilingArgs.level });
      } else {
        if (acceptArg === undefined) throw usage(sayServe('errors.usage', { usage: sayServe('usage.acceptWorkers') }));
        changed = (await control.changeRemote(box.instanceId, { kind: 'accept-workers', acceptWorkers: acceptArg }))
          .body;
        what = sayServe('peer.acceptWhat', { state: acceptArg ? 'on' : 'off' });
      }
      say(changed, [sayServe('peer.changed', { name: changed.name, what })]);
      return EXIT.ok;
    }
    const answer = await control.remote(box.instanceId);
    const remote = answer.body;
    const rows = remote.machines.map((m) =>
      sayServe('machines.row', {
        id: m.id,
        name: m.name,
        os: m.os,
        arch: m.arch,
        state: machineState(m),
        ceiling: m.ceiling ?? m.level,
        leases: m.leases.length,
      }),
    );
    if (name === 'machines') {
      say(
        { machines: remote.machines },
        rows.length === 0 ? [sayServe('peer.noMachines', { name: remote.name })] : rows,
      );
      return EXIT.ok;
    }
    const lan = remote.lan;
    const gateway = remote.gateway;
    const online = remote.machines.filter((m) => m.online).length;
    say(remote, [
      sayServe('peer.header', { name: remote.name, instanceId: remote.instanceId }),
      ...(lan === null || !lan.running || lan.url === null
        ? [sayServe('peer.lanOff')]
        : [sayServe('peer.lanOn', { url: lan.url }), ...(lan.passwordSet ? [] : [sayServe('peer.lanNoPassword')])]),
      !gateway.acceptWorkers
        ? sayServe('peer.gatewayOff')
        : gateway.running && gateway.url !== null
          ? sayServe('peer.gatewayOn', { url: gateway.url, fingerprint: gateway.fingerprint ?? '-' })
          : sayServe('peer.gatewayIdle', { problem: gateway.problem ?? '-' }),
      sayServe('status.machines', { count: remote.machines.length, online }),
    ]);
    return EXIT.ok;
  }

  switch (name) {
    case 'status': {
      const lan = await control.lan();
      const gateway = await control.gateway();
      const machines = await control.machines();
      // The LAN swarm (an engine without it, as in the old hosted build, answers no status: nothing is listed).
      const swarm = await control.swarm().then(
        (answer) => answer.body,
        () => null,
      );
      const online = machines.body.machines.filter((m) => m.online).length;
      const gatewayLine = !gateway.body.acceptWorkers
        ? sayServe('status.gatewayOff')
        : gateway.body.running && gateway.body.url !== null
          ? sayServe('status.gatewayOn', { url: gateway.body.url, fingerprint: gateway.body.fingerprint ?? '-' })
          : sayServe('status.gatewayIdle', { problem: gateway.body.problem ?? '-' });
      say(
        {
          engine: {
            pid: reached.attach.pid,
            port: reached.attach.port,
            version: reached.attach.version,
            dir: reached.dir,
          },
          lan: lan.body,
          gateway: gateway.body,
          machines: machines.body.machines.length,
          online,
          swarm:
            swarm === null
              ? null
              : {
                  linked: swarm.instances.filter((instance) => instance.linked),
                  peers: swarm.peers,
                  remoteChanges: swarm.remoteChanges,
                },
        },
        [
          sayServe('status.engine', {
            pid: reached.attach.pid,
            port: reached.attach.port,
            version: reached.attach.version,
            dir: reached.dir,
          }),
          ...lanLines(lan.body),
          gatewayLine,
          sayServe('status.machines', { count: machines.body.machines.length, online }),
          ...(swarm === null ? [] : swarmLines(swarm)),
        ],
      );
      return EXIT.ok;
    }
    case 'remote-changes': {
      if (remoteChangesArg === undefined)
        throw usage(sayServe('errors.usage', { usage: sayServe('usage.remoteChanges') }));
      const answer = await control.setRemoteChanges(remoteChangesArg);
      say(answer.body.remoteChanges, [sayServe(remoteChangesArg ? 'remoteChanges.on' : 'remoteChanges.off')]);
      warn(answer.warnings);
      return EXIT.ok;
    }
    case 'pair': {
      const made = await control.pairingCode();
      const gateway = (await control.gateway()).body;
      const lines = [sayServe('pair.code', { code: made.body.code, expires: made.body.expiresAt })];
      if (gateway.running && gateway.url !== null && gateway.fingerprint !== null) {
        lines.push(
          sayServe('pair.howTo', { code: made.body.code, url: gateway.url, fingerprint: gateway.fingerprint }),
        );
      } else {
        lines.push(sayServe('pair.noGateway', { problem: gateway.problem ?? 'workers are not accepted' }));
      }
      say({ ...made.body, gateway }, lines);
      warn(made.warnings);
      return EXIT.ok;
    }
    case 'machines': {
      const list = await control.machines();
      say(
        list.body,
        list.body.machines.length === 0
          ? [sayServe('machines.none')]
          : list.body.machines.map((m) =>
              sayServe('machines.row', {
                id: m.id,
                name: m.name,
                os: m.os,
                arch: m.arch,
                state: machineState(m),
                ceiling: m.ceiling ?? m.level,
                leases: m.leases.length,
              }),
            ),
      );
      warn(list.warnings);
      return EXIT.ok;
    }
    case 'ceiling': {
      if (ceilingArgs === undefined) throw usage(sayServe('errors.usage', { usage: sayServe('usage.ceiling') }));
      const before = findMachine((await control.machines()).body.machines, ceilingArgs.machine);
      const after = await control.setCeiling(before.id, ceilingArgs.level);
      const ended = Math.max(0, before.leases.length - after.body.leases.length);
      say({ machine: after.body, ended }, [
        sayServe('ceiling.set', { name: after.body.name, ceiling: after.body.ceiling ?? ceilingArgs.level, ended }),
      ]);
      warn(after.warnings);
      return EXIT.ok;
    }
    case 'accept-workers': {
      if (acceptArg === undefined) throw usage(sayServe('errors.usage', { usage: sayServe('usage.acceptWorkers') }));
      const answer = await control.setAcceptWorkers(acceptArg);
      say(answer.body, [sayServe(acceptArg ? 'acceptWorkers.on' : 'acceptWorkers.off')]);
      warn(answer.warnings);
      return EXIT.ok;
    }
    case 'password': {
      const patch = passwordNone ? { skipPassword: true } : { password: trimPassword(await readStdin(io.stdin)) };
      if ('password' in patch && patch.password === '') throw usage(sayServe('password.empty'));
      let status;
      try {
        status = await control.setLan(patch);
      } catch (error) {
        if (error instanceof CliError)
          throw new CliError(EXIT.failed, sayServe('errors.lan', { message: error.message }));
        throw error;
      }
      say(status.body, [
        sayServe(passwordNone ? 'password.cleared' : 'password.set'),
        ...(passwordNone ? lanLines(status.body).filter((l) => l.startsWith('WARNING')) : []),
      ]);
      return EXIT.ok;
    }
  }
}
