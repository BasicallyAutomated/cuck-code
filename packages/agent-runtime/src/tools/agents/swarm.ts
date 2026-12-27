/**
 * The LAN swarm's tools (L.23), in the `agents` folder beside the room: other copies of the app on the person's own
 * network that this one is paired with. A session reaches them here instead of only through the host's swarm service:
 *
 *  - `list_swarm`: the instances connected now, which of them this app uses (their machine here, how far each lets
 *    this app go, the folders their sessions may open), and the open work in every connected queue;
 *  - `post_swarm_work`, `take_swarm_work`, `finish_swarm_work`, `give_back_swarm_work`: the work queues. Work is held
 *    by ONE session at a time (the instance whose queue it is decides, in one compare-and-swap); taking it authorises
 *    nothing: the session still works under its own mode and machines;
 *  - `run_on_swarm_machine`: one command on a peer's machine, in a lease opened for it and ended with it. The PEER's
 *    ceiling for this app decides (Sandbox by default: in its sandbox; Direct runs as its user), and this session's own
 *    gate asks first, as for any command.
 *
 * Posts and work from other instances inform only: none approves a prompt, raises a mode or answers for a person.
 */
import { defineTool, type AgentToolResult, type AnyAgentTool } from '../types.ts';
import { hostExtension, objectInput } from './extension.ts';
import type { RoomPortResult } from './room.ts';

/** An instance on the network this app is connected to, or uses. */
export interface SwarmInstanceListing {
  readonly instanceId: string;
  readonly name: string;
  /** Connected now (its rooms and work reach this app). */
  readonly connected: boolean;
  /** This app uses it: its machine here (`run_on_swarm_machine` takes the instance), and whether that link is up. */
  readonly uses: boolean;
  readonly machineId: string | null;
  readonly online: boolean;
  /** How far it lets this app go on it (`none`, `sandbox`, `direct`, `full`); null when this app does not use it. */
  readonly ceiling: string | null;
  /** The folders its sessions may open there (a command's `folder` is one of these, or inside one). */
  readonly folders: readonly string[];
  /** Its engines (Claude Code, OpenCode) may be leased by this app's sessions, as far as its ceiling allows. */
  readonly lendsEngines: boolean;
}

export interface SwarmWorkListing {
  readonly id: string;
  /** The instance whose queue holds it, and its name. */
  readonly instanceId: string;
  readonly instanceName: string;
  readonly title: string;
  readonly detail: string;
  readonly postedBy: string;
  readonly state: 'queued' | 'claimed' | 'done';
  readonly holderName: string | null;
  /** This session holds it. */
  readonly yours: boolean;
  readonly leaseExpiresAt: string | null;
  readonly result: string | null;
}

export interface SwarmReadingListing {
  /** This app on the network. */
  readonly self: { readonly instanceId: string; readonly name: string };
  readonly instances: readonly SwarmInstanceListing[];
  /** Open work in this app's queue and every connected instance's. */
  readonly work: readonly SwarmWorkListing[];
}

export interface SwarmCommandListing {
  readonly instanceName: string;
  readonly level: 'sandbox' | 'direct';
  readonly exitCode: number | null;
  readonly output: string;
  readonly truncated: boolean;
  readonly ms: number;
}

/** What the host gives the folder (attach it with `attachHostExtension(ports, SWARM, port)`). */
export interface SwarmToolPort {
  read(sessionId: string): Promise<RoomPortResult<SwarmReadingListing>>;
  postWork(
    sessionId: string,
    input: { readonly title: string; readonly detail?: string },
  ): Promise<RoomPortResult<SwarmWorkListing>>;
  takeWork(
    sessionId: string,
    input: { readonly instanceId: string; readonly itemId: string },
  ): Promise<RoomPortResult<SwarmWorkListing>>;
  finishWork(
    sessionId: string,
    input: { readonly instanceId: string; readonly itemId: string; readonly result: string },
  ): Promise<RoomPortResult<SwarmWorkListing>>;
  giveBackWork(
    sessionId: string,
    input: { readonly instanceId: string; readonly itemId: string },
  ): Promise<RoomPortResult<SwarmWorkListing>>;
  run(
    sessionId: string,
    input: {
      readonly instanceId: string;
      readonly command: string;
      readonly folder?: string;
      readonly level: 'sandbox' | 'direct';
      readonly timeoutMs?: number;
    },
  ): Promise<RoomPortResult<SwarmCommandListing>>;
}

export const SWARM = hostExtension<SwarmToolPort>('swarm');

/** Where the session's turns run after a move (`move_session_to_peer`). */
export interface SwarmMoveListing {
  readonly instanceId: string;
  readonly instanceName: string;
  readonly engine: 'claude-code' | 'opencode' | 'codex';
  readonly folder: string;
  /** When it takes effect: always the session's next turn (this one finishes here). */
  readonly from: 'next turn';
}

/**
 * The session's move to a peer's engine (L.23), given by the host's sessions module beside SWARM when this app is in
 * a LAN swarm: the same path as the person's Runs on control (the peer asked first, under its ceiling and folders).
 */
export interface SwarmMovePort {
  move(
    sessionId: string,
    input: {
      readonly instance: string;
      readonly engine: 'claude-code' | 'opencode' | 'codex';
      readonly folder: string;
    },
  ): Promise<RoomPortResult<SwarmMoveListing>>;
}

export const SWARM_MOVE = hostExtension<SwarmMovePort>('swarm-move');

/** Tools that talk or look, not work (the chatter guard's view): every swarm tool but the command. */
export const SWARM_TALK: ReadonlySet<string> = new Set([
  'list_swarm',
  'post_swarm_work',
  'take_swarm_work',
  'finish_swarm_work',
  'give_back_swarm_work',
]);

const instanceField = {
  type: 'string',
  max: 80,
  description: 'The instance’s id, exactly as list_swarm gives it (`instanceId`).',
} as const;
const itemField = { type: 'string', max: 60, description: 'The work item’s id (from list_swarm).' } as const;

const listInput = objectInput({}, []);
const postInput = objectInput(
  {
    title: { type: 'string', max: 200, description: 'What needs doing, in one line.' },
    detail: { type: 'string', min: 0, max: 4000, description: 'Anything the session taking it needs to know.' },
  },
  ['title'],
);
const itemInput = objectInput({ instanceId: instanceField, itemId: itemField }, ['instanceId', 'itemId']);
const finishInput = objectInput(
  {
    instanceId: instanceField,
    itemId: itemField,
    result: { type: 'string', min: 0, max: 4000, description: 'What was done (the poster reads it).' },
  },
  ['instanceId', 'itemId', 'result'],
);
const runInput = objectInput(
  {
    instanceId: instanceField,
    command: { type: 'string', max: 8000, description: 'The shell command to run there.' },
    folder: {
      type: 'string',
      max: 1000,
      description:
        'The folder it runs in on that machine: one of its `folders` from list_swarm, or inside one (default: its first).',
    },
    direct: {
      type: 'boolean',
      description:
        'Run it directly as that machine’s user (default false: in its sandbox). Only when it lets this app go to Direct.',
    },
    timeoutMs: { type: 'integer', min: 1000, max: 600_000, description: 'How long it may run (default 2 minutes).' },
  },
  ['instanceId', 'command'],
);

const refused = <T>(reason: string): AgentToolResult<T> => ({ ok: false, reason: 'refused', message: reason });
const answer = <T>(result: RoomPortResult<T>): AgentToolResult<T> =>
  result.ok ? { ok: true, value: result.value } : refused(result.reason);

export function swarmTools(port: SwarmToolPort): readonly Omit<AnyAgentTool, 'folder'>[] {
  return [
    defineTool({
      name: 'list_swarm',
      description:
        'Lists the other copies of this app on your person’s network that this one is paired with (the LAN swarm): which are connected, which this app uses (a machine you can run a command on with run_on_swarm_machine, how far it lets this app go, the folders its sessions may open), and the open work in every connected queue. An empty `instances` means nothing is paired or connected now, not that the swarm is broken. The swarm room itself is read_room with `room: "swarm"`.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'the LAN swarm',
      async execute(run): Promise<AgentToolResult<SwarmReadingListing>> {
        return answer(await port.read(run.session.id));
      },
    }),
    defineTool({
      name: 'post_swarm_work',
      description:
        'Posts work to this app’s queue for any session on the network to take (another instance’s sessions see it in list_swarm). Use it to hand a piece of work to whoever is free; say in `detail` what they need to know. It approves nothing and changes no mode.',
      input: postInput.schema,
      inputJsonSchema: postInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `swarm work: ${input.title}`,
      async execute(run, input): Promise<AgentToolResult<SwarmWorkListing>> {
        return answer(
          await port.postWork(run.session.id, {
            title: input.title,
            ...(input.detail === undefined ? {} : { detail: input.detail }),
          }),
        );
      },
    }),
    defineTool({
      name: 'take_swarm_work',
      description:
        'Takes a queued work item from any connected instance’s queue (or this app’s own). It is held by ONE session: if another took it first you are refused, so pick another. Your hold lasts 10 minutes and is renewed by taking it again; finish it with finish_swarm_work or give it back with give_back_swarm_work. Taking work authorises nothing: you still work under your own mode and machines.',
      input: itemInput.schema,
      inputJsonSchema: itemInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `take ${input.itemId}`,
      async execute(run, input): Promise<AgentToolResult<SwarmWorkListing>> {
        return answer(await port.takeWork(run.session.id, { instanceId: input.instanceId, itemId: input.itemId }));
      },
    }),
    defineTool({
      name: 'finish_swarm_work',
      description:
        'Marks a work item you hold done, with what was done (`result`, read by whoever posted it). Only the session holding it may finish it.',
      input: finishInput.schema,
      inputJsonSchema: finishInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `finish ${input.itemId}`,
      async execute(run, input): Promise<AgentToolResult<SwarmWorkListing>> {
        return answer(
          await port.finishWork(run.session.id, {
            instanceId: input.instanceId,
            itemId: input.itemId,
            result: input.result,
          }),
        );
      },
    }),
    defineTool({
      name: 'give_back_swarm_work',
      description: 'Gives a work item you hold back to its queue, so another session can take it.',
      input: itemInput.schema,
      inputJsonSchema: itemInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `give back ${input.itemId}`,
      async execute(run, input): Promise<AgentToolResult<SwarmWorkListing>> {
        return answer(await port.giveBackWork(run.session.id, { instanceId: input.instanceId, itemId: input.itemId }));
      },
    }),
    defineTool({
      name: 'run_on_swarm_machine',
      description:
        'Runs one shell command on the machine of an instance this app uses on the network (list_swarm: `uses: true`), in a lease opened for it and ended with it, and answers its exit code and output. THAT machine decides how far it lets this app go: Sandbox (its default) runs the command in its sandbox, never as its user; `direct: true` runs it as its user and is refused unless it lets this app go to Direct. `folder` must be one of its folders. Every command is in its audit, on this app.',
      input: runInput.schema,
      inputJsonSchema: runInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 3,
      target: (input) => `${input.command} (on ${input.instanceId})`,
      async execute(run, input): Promise<AgentToolResult<SwarmCommandListing>> {
        return answer(
          await port.run(run.session.id, {
            instanceId: input.instanceId,
            command: input.command,
            level: input.direct === true ? 'direct' : 'sandbox',
            ...(input.folder === undefined ? {} : { folder: input.folder }),
            ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
          }),
        );
      },
    }),
  ];
}

const moveInput = objectInput(
  {
    instance: {
      type: 'string',
      max: 200,
      description: 'The instance: its `instanceId` or name from list_swarm, or `auto` for the first that would run it.',
    },
    engine: { type: 'string', max: 20, description: 'Its engine to run the session on: `claude-code` or `opencode`.' },
    folder: {
      type: 'string',
      max: 1000,
      description: 'The folder there it works in: one of its `folders` from list_swarm, or inside one.',
    },
  },
  ['instance', 'engine', 'folder'],
);

/** `move_session_to_peer` (only when the host attaches SWARM_MOVE). */
export function swarmMoveTools(port: SwarmMovePort): readonly Omit<AnyAgentTool, 'folder'>[] {
  return [
    defineTool({
      name: 'move_session_to_peer',
      description:
        'Moves THIS session to a paired instance’s engine (Claude Code or OpenCode on another computer of your person’s, list_swarm: `lendsEngines`): from your next turn on, the turns run there, in that folder, with its account, and stream back here. `instance` is a paired app’s id or name from list_swarm, never an AutoHUB machine from list_machines. Your person is asked first, as for any action that runs things. The other computer is asked at once whether it would run it (it needs Direct or Full for this app, and the folder inside its folders) and again at every turn. This turn finishes here: say what you moved and why, then end it. Your person can move it back with Runs on.',
      input: moveInput.schema,
      inputJsonSchema: moveInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 3,
      target: (input) => `run this session on ${input.instance} (${input.engine}, ${input.folder})`,
      async execute(run, input): Promise<AgentToolResult<SwarmMoveListing>> {
        if (input.engine !== 'claude-code' && input.engine !== 'opencode')
          return { ok: false, reason: 'invalid', message: 'engine is `claude-code` or `opencode`' };
        return answer(
          await port.move(run.session.id, { instance: input.instance, engine: input.engine, folder: input.folder }),
        );
      },
    }),
  ];
}
