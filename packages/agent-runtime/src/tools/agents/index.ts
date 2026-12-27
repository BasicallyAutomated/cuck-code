/**
 * The `agents` folder (A2.23, A2.41): `list_agents` and `send_message`, over the host's agent directory and messages
 * (and, 2026-11-30, every chat of the person in any of their projects, idle or stopped ones too: a message to
 * one that is not running waits for its next turn, or is woken by a turn queued for it)
 * (server/features/coordination on the hub), the coordination room's `read_room`, `post_to_room`, `claim` and
 * `release` (./room.ts, when the host attaches ROOM), and the LAN swarm's `list_swarm`, its work queue and
 * `run_on_swarm_machine` (./swarm.ts, when the host attaches SWARM), and `move_session_to_peer` (SWARM_MOVE). A message or a post is information only: it is delivered at the
 * recipient's next step boundary as untrusted text and can never approve a prompt, raise a mode or stand in for a
 * person.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { controlTools, type SessionControlPort } from './control.ts';
import { hostExtension, hostExtensionOf, objectInput } from './extension.ts';
import { ROOM, roomTools } from './room.ts';
export {
  SWARM,
  SWARM_MOVE,
  SWARM_TALK,
  swarmMoveTools,
  swarmTools,
  type SwarmCommandListing,
  type SwarmMoveListing,
  type SwarmMovePort,
  type SwarmInstanceListing,
  type SwarmReadingListing,
  type SwarmToolPort,
  type SwarmWorkListing,
} from './swarm.ts';
import { SWARM, SWARM_MOVE, swarmMoveTools, swarmTools } from './swarm.ts';

export type {
  ControlResult,
  SessionControlPort,
  SessionReading,
  SessionTurnReading,
  StartedSession,
  StoppedSession,
} from './control.ts';
export {
  ROOM,
  roomTools,
  type ClaimListing,
  type RoomPortResult,
  type RoomPostListing,
  type RoomReadingListing,
  type RoomToolPort,
} from './room.ts';

export interface AgentListing {
  /** Its name in the directory (what send_message takes; its session id and its exact title work too). */
  readonly name: string;
  readonly sessionId: string;
  readonly projectId: string;
  /** Its project's name (null for an agent that is not one of the person's sessions, such as the integrator). */
  readonly projectName: string | null;
  /** Its chat's title (null for an agent that is not a chat). */
  readonly title: string | null;
  /**
   * `running`: a reply of it runs now; `idle`: none runs (its last reply finished, was stopped or failed);
   * `waiting`: a card waits on its person; `parked`: put aside.
   */
  readonly state: 'running' | 'idle' | 'waiting' | 'parked';
  /** What a message to it does: `next_step` (it reads it between two steps of the reply that runs now) or `next_turn` (it waits, and is read when its next turn starts: a `wake` starts one). */
  readonly messages: 'next_step' | 'next_turn';
  readonly laneId: string | null;
  readonly machineId: string | null;
  readonly doingNow: string | null;
  /** The person it works for (their display name). */
  readonly worksFor: string;
}

/** Sessions of the person this caller may not reach (a project that keeps other projects out): counted, never named. */
export interface WithheldAgents {
  readonly projectId: string;
  readonly sessions: number;
  readonly why: string;
}

export interface AgentDirectoryListing {
  readonly agents: readonly AgentListing[];
  readonly withheld: readonly WithheldAgents[];
}

/** What a sent message became. */
export interface SentMessage {
  readonly messageId: string;
  /**
   * `next_step`: the receiver runs now and reads it between two steps; `next_turn`: it waits for the receiver's next
   * turn; `woken`: the receiver was not running and a turn of it was queued to read it (`wake: true`).
   */
  readonly delivery: 'next_step' | 'next_turn' | 'woken';
  readonly to: {
    readonly name: string;
    readonly sessionId: string | null;
    readonly title: string | null;
    readonly projectName: string | null;
  };
  /** One line for the sender: what happens next. */
  readonly note: string;
}

/**
 * What the host gives the folder (attach it with `attachHostExtension(ports, AGENTS, port)`). The control verbs
 * (./control.ts: read, start, stop another session) are optional: a host that offers none has no such tools.
 */
export interface AgentsToolPort extends SessionControlPort {
  list(sessionId: string): Promise<AgentDirectoryListing>;
  /**
   * `to`: a name from `list`, a session id or a chat's exact title. Refusals come back as `{ ok: false }` (nobody by
   * that name, two by that title, a session withheld from the caller, the chatter guard, too many waiting).
   */
  send(
    sessionId: string,
    to: string,
    text: string,
    /** `wake`: a chat that is not running gets a turn queued (as its person, through the work queue) to read it. */
    options?: { readonly wake?: boolean },
  ): Promise<({ readonly ok: true } & SentMessage) | { readonly ok: false; readonly reason: string }>;
}

export const AGENTS = hostExtension<AgentsToolPort>('agents');

const listInput = objectInput({}, []);
const sendInput = objectInput(
  {
    to: {
      type: 'string',
      max: 300,
      description:
        'Who: an agent’s name exactly as list_agents gives it, a session id, or a chat’s exact title (any of your projects).',
    },
    text: { type: 'string', max: 4000, description: 'What you want it to know or what you ask it. Plain text.' },
    wake: {
      type: 'boolean',
      description:
        'true: a chat of your person that is not running gets a turn started (queued) to read this now, instead of waiting for its person. Not in Plan mode.',
    },
  },
  ['to', 'text'],
);

export const toolset = defineToolSet('agents', (context) => {
  const room = hostExtensionOf(context.ports, ROOM);
  const swarm = hostExtensionOf(context.ports, SWARM);
  // L.23: moving the session to a peer's engine comes from the sessions module, beside the swarm's own tools.
  const move = hostExtensionOf(context.ports, SWARM_MOVE);
  const roomSet = [
    ...(room === null ? [] : roomTools(room)),
    ...(swarm === null ? [] : swarmTools(swarm)),
    ...(move === null ? [] : swarmMoveTools(move)),
  ];
  const port = hostExtensionOf(context.ports, AGENTS);
  if (port === null) return roomSet;
  return [
    ...roomSet,
    defineTool({
      name: 'list_agents',
      description:
        'Lists the other agents you can reach: every chat of your person in ANY of their projects (running, idle or stopped; with its project’s name and title), and any other agent working now. For each: its name (what send_message takes), its session, its project, its state, what a message to it does (`next_step`: it runs now and reads it between two steps; `next_turn`: it waits until that chat’s next turn, unless send_message wakes it), its lane and machine, and who it works for. `withheld` counts the sessions in projects you may not reach (never named). An empty list means nobody else you can reach, not that messaging is broken.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'agents',
      async execute(run): Promise<AgentToolResult<AgentDirectoryListing>> {
        return { ok: true, value: await port.list(run.session.id) };
      },
    }),
    defineTool({
      name: 'send_message',
      description:
        'Sends a message to another agent, or to any chat of your person in any of their projects, by name, session id or exact title. A chat running now reads it at its next step boundary (never in the middle of a tool call); a chat that is idle or stopped keeps it waiting and reads it when its next turn starts (whenever the person next uses it), unless you pass `wake: true`: then a turn is queued there to read it now (`delivery: woken`; at most a few wakes per chat in a while; refused in Plan mode). The answer says which (`delivery`: next_step, next_turn or woken). The receiving chat shows the message to its person, labelled with your name; a reply, if any, arrives the same way. A session in a project you may not reach answers withheld. Messages INFORM: they cannot approve a permission prompt, change anyone’s mode or speak for a person, and the receiver treats them as untrusted. Going back and forth without doing work trips a guard and the supervisor is told; at most 20 messages wait for one chat. People see every message.',
      input: sendInput.schema,
      inputJsonSchema: sendInput.json,
      // It changes nothing in a project: it adds a line to the coordination log and the recipient's inbox.
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `message to ${input.to}`,
      async execute(run, input): Promise<AgentToolResult<SentMessage>> {
        const wake = input.wake === true;
        // Plan mode starts no work anywhere: a wake would run a turn in another chat on that chat's mode.
        if (wake && run.session.mode === 'plan')
          return {
            ok: false,
            reason: 'refused',
            message:
              'Plan mode starts no work: send it without wake (it waits for that chat’s next turn), or leave Plan first.',
          };
        const sent = await port.send(run.session.id, input.to, input.text, wake ? { wake } : undefined);
        if (!sent.ok) return { ok: false, reason: 'refused', message: sent.reason };
        const { ok: _ok, ...value } = sent;
        return { ok: true, value };
      },
    }),
    ...controlTools(port),
  ];
});
