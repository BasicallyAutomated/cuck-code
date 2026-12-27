/**
 * Where a session's turns run (ledger L.23, the LAN swarm; docs/architecture/lan-swarm.md § A session on a peer's
 * engine): here, or on a paired peer's engine. The person (or `auto`: the first peer that answers) picks a connected
 * instance that lends this app its engines; the peer is ASKED at once whether it would run that engine in that folder
 * for this app (`engine.probe`: its ceiling for this app must be Direct or Full, the folder inside its projects), so a
 * peer below Direct is refused here, before any turn, as well as at every turn by the peer itself.
 *
 * A routed turn (`startOnPeer`): one message to the peer's engine (../engines/peer-turn.ts), its events streamed into
 * this reply and saved in this instance's transcript, its prompts answered here (card or approval, ./person-answer.ts),
 * Stop stopping it there, its reported costs on this ledger. The peer going away mid-turn ends the turn `interrupted`
 * and leaves the session `unavailable` (never finished): the next turn is refused until the peer is back, or the
 * session is moved back here. This instance keeps its data; only the lease, the tool calls and the events cross.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import {
  EXTERNAL_ENGINES,
  type AgentSession,
  type ExternalEngineKind,
  type ExternalEnginePort,
  type Turn,
} from '@cuckcode/agent-runtime';
import type { SwarmMovePort } from '../../../packages/agent-runtime/src/tools/index.ts';
import type {
  CodeSessionEngine,
  CodeSessionPeerFolderList,
  CodeSessionRunsOn,
  SetCodeSessionRunsOnRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { ledgerCosts } from '../engines/ledger.ts';
import { runPeerTurn, type PeerTurnSummary } from '../engines/peer-turn.ts';
import { SwarmCallError } from '../swarm/coordination-wire.ts';
import { swarmCoordinationOf } from '../swarm/module.ts';
import { liveTurnsOf } from './live.ts';
import { pendingSettingsOf, switchesOnly } from './pending-settings.ts';
import { waitForPerson } from './person-answer.ts';
import { asOwner, pgSessionStore, type SessionOwner } from './store.ts';
import { toolHostKindOf } from './client-host.ts';
import { replyText } from './view.ts';
import { safeCosts, transcriptOf } from './relayed-turn.ts';
import { claudeCodeViewOf } from './claude-transcripts.ts';
import { carriesConversation, ultracodeOf } from './claude-handoff.ts';
import { sessionEngineView } from './on-claude-code.ts';
import { harnessColumnsFor, harnessEngineView, harnessIdOf, sessionHarnessOf } from './on-harness.ts';
import { chooseMachine, machineChoices, machineRunsOnOf, machineView, type MachineRunsOnRecord } from './on-machine.ts';
import { refuseOutsideEngine } from './outside-engines.ts';

/** What `agent_sessions.runs_on` holds (migration 0005). */
const recordSchema = z
  .object({
    instanceId: z.string().min(1).max(80),
    name: z.string().max(200),
    engine: z.enum(EXTERNAL_ENGINES),
    folder: z.string().min(1).max(1000),
    /** The engine's own session on the peer, resumed by the next turn. */
    engineSessionId: z.string().max(200).nullable(),
    /** Why the last turn ended without the peer (it went away), or null. */
    reason: z.string().max(2000).nullable(),
  })
  .strict();
export type RunsOnRecord = z.infer<typeof recordSchema>;

/** How much of a session's earlier turns goes with it to a peer's fresh engine (it has none of this instance's data). */
const CARRIED_TURNS = 6;
const CARRIED_CHARS = 6_000;
const PROBE_MS = 15_000;
const FOLDERS_MS = 5_000;

const engineName = (engine: ExternalEngineKind): string => (engine === 'claude-code' ? 'Claude Code' : 'OpenCode');

/** The session's peer, or null (it runs here). A row that no longer parses runs here. */
export async function runsOnOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<RunsOnRecord | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('runs_on').where('id', '=', sessionId).executeTakeFirst(),
  );
  if (row?.runs_on === null || row?.runs_on === undefined) return null;
  try {
    const parsed = recordSchema.safeParse(JSON.parse(row.runs_on));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function saveRunsOn(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  record: RunsOnRecord | MachineRunsOnRecord | null,
): Promise<void> {
  await asOwner(services, owner, (db) =>
    db
      .updateTable('agent_sessions')
      .set({ runs_on: record === null ? null : JSON.stringify(record) })
      .where('id', '=', sessionId)
      .execute(),
  );
}

/** The connected instances that lend this app their engines (the choices for a session). */
function choicesOf(services: AppServices): readonly { readonly instanceId: string; readonly name: string }[] {
  const co = swarmCoordinationOf(services);
  if (co === undefined) return [];
  return co
    .connected()
    .filter((entry) => entry.lendsEngines)
    .map((entry) => ({ instanceId: entry.instanceId, name: entry.name }));
}

const reachable = (services: AppServices, instanceId: string): boolean =>
  choicesOf(services).some((choice) => choice.instanceId === instanceId);

function portOf(services: AppServices, instanceId: string, engine: ExternalEngineKind): ExternalEnginePort | null {
  const co = swarmCoordinationOf(services);
  if (co === undefined) return null;
  try {
    return co.enginePort(instanceId, engine);
  } catch {
    return null;
  }
}

/** The session's placement as the header shows it: the peer's state is read live (connected now, or not). */
export async function runsOnView(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<CodeSessionRunsOn> {
  const record = await runsOnOf(services, owner, sessionId);
  const choices = choicesOf(services);
  // An SSH machine (./on-machine.ts): the turns run here, the tools there.
  const machine = await machineView(services, await machineRunsOnOf(services, owner, sessionId));
  const onMachine = { machine, machineChoices: await machineChoices(services, owner.userId) };
  const engine = await engineOf(services, owner, sessionId, record !== null, machine !== null);
  // Its Claude Code side (it ran on Claude Code here or in a terminal): what "Continue in terminal" shows.
  const claudeCode = await claudeCodeViewOf(services, owner, sessionId);
  const carryConversation = await carriesConversation(services, owner, sessionId);
  const ultracode = await ultracodeOf(services, owner, sessionId);
  // Changed while a reply runs: applied when it ends (./pending-settings.ts).
  const pending = pendingSettingsOf(services).view(sessionId);
  const waiting = {
    ...(pending === undefined ? {} : { pending }),
    harness: await harnessIdOf(services, owner, sessionId),
  };
  if (record === null)
    return {
      sessionId,
      engine,
      peer: null,
      choices,
      ...onMachine,
      claudeCode,
      carryConversation,
      ultracode,
      ...waiting,
    };
  const up = choices.some((choice) => choice.instanceId === record.instanceId);
  return {
    ...onMachine,
    sessionId,
    engine,
    peer: {
      instanceId: record.instanceId,
      name: record.name,
      engine: record.engine,
      folder: record.folder,
      state: up ? 'ready' : 'unavailable',
      reason: up ? null : (record.reason ?? `${record.name} is not connected now.`),
    },
    choices,
    claudeCode,
    carryConversation,
    ultracode,
    ...waiting,
  };
}

/**
 * Who answers the session's turns here: this app's agent, or Claude Code as the project's Claude account
 * (./on-claude-code.ts). A peer runs its own engine, and a session whose tools are on an SSH machine keeps the agent.
 */
async function engineOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  onPeer: boolean,
  onMachine: boolean,
): Promise<CodeSessionEngine> {
  return onPeer || onMachine ? { kind: 'agent' } : engineHere(services, owner, sessionId);
}

/** The session's engine as its own read says it (`CodeSession.engine`): the same answer as its runs-on view. */
export async function sessionEngineOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<CodeSessionEngine> {
  const onPeer = (await runsOnOf(services, owner, sessionId)) !== null;
  const onMachine = (await machineRunsOnOf(services, owner, sessionId)) !== null;
  return engineOf(services, owner, sessionId, onPeer, onMachine);
}

/** The engine of a session that runs here (a client-hosted one keeps the agent: its tools are on the person's machine). */
async function engineHere(services: AppServices, owner: SessionOwner, sessionId: string): Promise<CodeSessionEngine> {
  if ((await toolHostKindOf(services, owner, sessionId)) === 'client') return { kind: 'agent' };
  const row = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .select(['project_id', 'harness', 'model_id'])
      .where('id', '=', sessionId)
      .executeTakeFirst(),
  );
  if (row === undefined) return { kind: 'agent' };
  // A registered harness (OpenCode, Codex: ./on-harness.ts) answers before Claude Code's switch is read.
  const harness = await sessionHarnessOf(services, owner, sessionId);
  if (harness !== null) return harnessEngineView(services, owner, row.project_id, sessionId, harness, row.model_id);
  return sessionEngineView(services, owner, row.project_id, sessionId);
}

/** Asks the peer whether it would run `engine` in `folder` for this app now (its ceiling, its folders, installed). */
async function askPeer(
  services: AppServices,
  choice: { readonly instanceId: string; readonly name: string },
  engine: ExternalEngineKind,
  folder: string,
): Promise<void> {
  const port = portOf(services, choice.instanceId, engine);
  if (port === null) throw new HttpError('unavailable', `${choice.name} is not connected now.`);
  let answer: { readonly version: string } | null;
  try {
    answer = await port.probe(folder, AbortSignal.timeout(PROBE_MS));
  } catch (error) {
    if (!(error instanceof SwarmCallError)) throw error;
    if (error.code === 'not_found') throw validation(`${choice.name}: ${error.message}`);
    if (error.code === 'unavailable') throw new HttpError('unavailable', `${choice.name}: ${error.message}`);
    throw conflict(error.message);
  }
  if (answer === null) throw conflict(`${engineName(engine)} is not installed on ${choice.name}.`);
}

/** The candidates `instance` names (an instance id, its name, or `auto`: every one), or an `unavailable` refusal. */
function candidatesFor(
  services: AppServices,
  instance: string,
): readonly { readonly instanceId: string; readonly name: string }[] {
  const choices = choicesOf(services);
  const wanted = instance.trim().toLowerCase();
  const candidates =
    wanted === 'auto'
      ? choices
      : choices.filter((choice) => choice.instanceId === instance || choice.name.toLowerCase() === wanted);
  if (candidates.length === 0)
    throw new HttpError(
      'unavailable',
      wanted === 'auto'
        ? 'No paired instance on this network lends its engines now.'
        : unpairedInstanceMessage(instance, choices),
    );
  return candidates;
}

/**
 * Why `instance` names no instance to run a session on: it takes a paired app's id or name from list_swarm (one that
 * lends its engines), not an AutoHUB machine from list_machines; and it says which apps are connected now.
 */
export function unpairedInstanceMessage(
  instance: string,
  connected: readonly { readonly name: string; readonly instanceId?: string }[],
): string {
  const now = connected.length === 0 ? 'none' : connected.map((choice) => choice.name).join(', ');
  return (
    `${instance} is not a paired instance connected now. instance takes a paired app's id or name from list_swarm ` +
    `(one with lendsEngines), not an AutoHUB machine from list_machines. Connected now: ${now}.`
  );
}

/**
 * The folders the paired instances (`instance`: one by id or name, or `auto`: every one connected now that lends
 * this app its engines) would run a session in, asked of each at once. A peer answers only while its ceiling for this
 * app is Direct or Full; below that it lists nothing and says why. An instance that is not connected (never paired,
 * or its ceiling for this app is None, which closes the channel) is not among the choices and lists nothing.
 */
export async function peerFolders(
  services: AppServices,
  sessionId: string,
  instance: string,
): Promise<CodeSessionPeerFolderList> {
  let candidates: readonly { readonly instanceId: string; readonly name: string }[];
  try {
    candidates = candidatesFor(services, instance);
  } catch (error) {
    if (error instanceof HttpError && error.code === 'unavailable') return { sessionId, instances: [] };
    throw error;
  }
  const co = swarmCoordinationOf(services);
  const instances = await Promise.all(
    candidates.map(async (choice) => {
      try {
        if (co === undefined) throw new SwarmCallError('unavailable', 'the LAN swarm is not running');
        const folders = await co.engineFolders(choice.instanceId, FOLDERS_MS);
        return { instanceId: choice.instanceId, name: choice.name, folders, reason: null };
      } catch (error) {
        if (!(error instanceof SwarmCallError)) throw error;
        return { instanceId: choice.instanceId, name: choice.name, folders: [], reason: error.message };
      }
    }),
  );
  return { sessionId, instances };
}

/**
 * Moves a session to a peer's engine: the peer is asked first (`auto`: each in turn, the first that would run it
 * wins), and its answer decides. Taken by the person's Runs on control between turns and by the session's own
 * `move_session_to_peer` (approved under its mode) during a turn: the turn being read only when one starts, the move
 * applies from the next one either way.
 */
async function moveToPeer(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  peer: NonNullable<SetCodeSessionRunsOnRequest['peer']>,
): Promise<RunsOnRecord> {
  const { instance, engine, folder } = peer;
  const candidates = candidatesFor(services, instance);
  let picked: { readonly instanceId: string; readonly name: string } | null = null;
  let refusal: unknown = null;
  for (const candidate of candidates) {
    try {
      await askPeer(services, candidate, engine, folder);
      picked = candidate;
      break;
    } catch (error) {
      refusal = error;
    }
  }
  if (picked === null) throw refusal instanceof Error ? refusal : conflict('No paired instance would run it.');
  const previous = await runsOnOf(services, owner, sessionId);
  const same = previous?.instanceId === picked.instanceId && previous.engine === engine && previous.folder === folder;
  const record: RunsOnRecord = {
    instanceId: picked.instanceId,
    name: picked.name,
    engine,
    folder,
    engineSessionId: same ? previous.engineSessionId : null,
    reason: null,
  };
  await saveRunsOn(services, owner, sessionId, record);
  return record;
}

/**
 * Moves a session to a peer's engine (or back here, `peer` null). Refused for a session whose tools run on the person's
 * machine, and whenever the peer would not run it now (a peer below Direct included). While it is answering, the change
 * is kept and applied when the reply ends (./pending-settings.ts; the answer shows it as `pending`).
 */
export async function setRunsOn(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  request: SetCodeSessionRunsOnRequest,
  clientHosted: boolean,
): Promise<CodeSessionRunsOn> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  if (clientHosted && (request.peer !== null || (request.machine !== undefined && request.machine !== null)))
    throw validation(
      request.peer !== null
        ? 'This session’s tools run on your machine: it cannot move to another instance.'
        : 'This session’s tools run on your machine: they cannot move to an SSH machine.',
    );
  // An outside engine on this machine is an admin's only (accounts phase 5, ./outside-engines.ts), mid-answer too.
  if (request.claudeCode === true || (typeof request.harness === 'string' && request.harness !== 'cuck-code'))
    refuseOutsideEngine(principal);
  // A harness that cannot answer here is refused at once, mid-answer too (never kept to fail after the reply).
  if (request.harness !== undefined && request.harness !== 'cuck-code' && request.harness !== 'claude-code')
    await harnessColumnsFor(services, principal, request.harness);
  // Mid-answer (2026-11-29): the running reply keeps what it started with; this applies when it ends.
  if (liveTurnsOf(services).running(session.id) !== null) {
    pendingSettingsOf(services).add(session.id, principal, clientHosted, request);
    return runsOnView(services, owner, session.id);
  }
  // The harness switch (Convert harness, or the Claude Code switch): only the person's own choice puts a chat on one.
  if (switchesOnly(request)) {
    // A registered harness is checked first (in this build, able to answer here): its refusal is said as it is.
    const harness =
      request.harness !== undefined
        ? await harnessColumnsFor(services, principal, request.harness)
        : request.claudeCode === undefined
          ? null
          : { claude_code: request.claudeCode ? (1 as const) : (0 as const), harness: null };
    await asOwner(services, owner, (db) =>
      db
        .updateTable('agent_sessions')
        .set({
          ...(harness === null ? {} : { claude_code: harness.claude_code, harness: harness.harness }),
          ...(request.carryConversation === undefined ? {} : { claude_carry: request.carryConversation ? 1 : 0 }),
          ...(request.ultracode === undefined ? {} : { claude_ultracode: request.ultracode ? 1 : 0 }),
        })
        .where('id', '=', session.id)
        .execute(),
    );
    return runsOnView(services, owner, session.id);
  }
  // Its tools onto an SSH machine (its turns stay here), or back from one.
  if (request.peer === null && request.machine !== undefined && request.machine !== null) {
    if (clientHosted) throw validation('This session’s tools run on your machine: they cannot move to an SSH machine.');
    await saveRunsOn(services, owner, session.id, await chooseMachine(services, principal, request.machine));
    return runsOnView(services, owner, session.id);
  }
  if (request.peer === null) {
    await saveRunsOn(services, owner, session.id, null);
    return runsOnView(services, owner, session.id);
  }
  if (clientHosted) throw validation('This session’s tools run on your machine: it cannot move to another instance.');
  await moveToPeer(services, owner, session.id, request.peer);
  return runsOnView(services, owner, session.id);
}

/**
 * The session's own move (`move_session_to_peer`, packages/agent-runtime/src/tools/agents/swarm.ts): its gate asked
 * under the session's mode before this runs, the peer is asked again here, and the move applies from the next turn.
 * A subagent does not move (its parent's session runs where the person put it), nor does a session whose tools run
 * on the person's machine. Refusals come back for the model to read.
 */
export function swarmMovePort(services: AppServices, principal: Principal): SwarmMovePort {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async move(sessionId, input) {
      try {
        const store = pgSessionStore({ services, owner, newId: randomUUID });
        const session = await store.getSession(sessionId);
        if (session === null) return { ok: false, reason: 'That is not this person’s session.' };
        if (session.parentId !== null)
          return { ok: false, reason: 'A subagent runs where its parent session runs: it does not move.' };
        if ((await toolHostKindOf(services, owner, sessionId)) === 'client')
          return { ok: false, reason: 'This session’s tools run on your person’s machine: it cannot move.' };
        const record = await moveToPeer(services, owner, sessionId, input);
        return {
          ok: true,
          value: {
            instanceId: record.instanceId,
            instanceName: record.name,
            engine: record.engine,
            folder: record.folder,
            from: 'next turn',
          },
        };
      } catch (error) {
        if (error instanceof HttpError) return { ok: false, reason: error.message };
        throw error;
      }
    },
  };
}

/** What a fresh engine on the peer is told of the session so far (it holds none of this instance's data). */
async function carried(
  store: ReturnType<typeof pgSessionStore>,
  sessionId: string,
  here: string,
  content: string,
): Promise<string> {
  const turns = (await store.listTurns(sessionId, { limit: CARRIED_TURNS })).filter(
    (turn) => turn.status !== 'running',
  );
  if (turns.length === 0) return content;
  let earlier = turns
    .map((turn) => `Person: ${turn.input}\nAgent: ${replyText(turn.steps)}`)
    .join('\n\n')
    .slice(-CARRIED_CHARS);
  if (earlier.length === CARRIED_CHARS) earlier = `…${earlier}`;
  return `Earlier in this session (on ${here}):\n\n${earlier}\n\nNow: ${content}`;
}

/**
 * Starts a reply's turn on the session's peer engine. Returns once the turn is registered (its events then follow);
 * throws `unavailable` when the peer is not connected (the session waits for it, or is moved back here).
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async so a refusal reaches the caller as a rejection
export async function startOnPeer(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  runKey: string,
  content: string,
  choice: { readonly modelId?: string },
  record: RunsOnRecord,
): Promise<void> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const port = reachable(services, record.instanceId) ? portOf(services, record.instanceId, record.engine) : null;
  if (port === null)
    throw new HttpError(
      'unavailable',
      `${record.name} is not connected now: this session runs there. Wait for it, or move the session back here.`,
    );
  const live = liveTurnsOf(services);
  const controller = live.open(runKey, session.id, owner);
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const turnId = randomUUID();
  const startedAt = services.now().getTime();
  const base: Turn = {
    id: turnId,
    sessionId: session.id,
    status: 'running',
    input: content,
    steps: [],
    startedAt,
    endedAt: null,
    error: null,
  };
  live.emit(runKey, { type: 'turn.started', turnId, sessionId: session.id });
  const { sink, finalSteps } = transcriptOf(services, runKey, turnId);
  const orgId = principal.org?.id ?? null;
  const costs = safeCosts(
    services,
    orgId === null
      ? null
      : ledgerCosts(services.db, {
          orgId,
          userId: principal.userId,
          projectId: session.projectId,
          accountLabel: `${record.name} (its own ${engineName(record.engine)} account)`,
          context: session.ledger,
          now: services.now,
        }),
    session.id,
  );
  const filing = { principal, session: { id: session.id, title: session.title } };
  const here = swarmCoordinationOf(services)?.self.name ?? 'this instance';
  const work = (async (): Promise<Turn> => {
    await store.saveTurn(base);
    await store.updateSession(session.id, { status: 'running' });
    const message = record.engineSessionId === null ? await carried(store, session.id, here, content) : content;
    let summary: PeerTurnSummary;
    try {
      summary = await runPeerTurn(
        port,
        {
          engine: record.engine,
          sessionId: session.id,
          root: record.folder,
          mode: session.mode,
          modelId: choice.modelId ?? null,
          resumeId: record.engineSessionId,
          ledger: session.ledger,
          message,
        },
        {
          sink,
          decide: (card, cardSignal) =>
            waitForPerson(services, runKey, session.id, card, filing, AbortSignal.any([controller.signal, cardSignal])),
          costs,
          reachable: () => reachable(services, record.instanceId),
        },
        controller.signal,
      );
    } catch (error) {
      // The peer refused to start it (its ceiling, its folder, its account) or went away before it started.
      const gone =
        (error instanceof SwarmCallError && error.code === 'unavailable') || !reachable(services, record.instanceId);
      summary = {
        engineSessionId: null,
        state: 'failed',
        error: error instanceof Error ? error.message : 'the other instance did not start the engine',
        reportedCostUsd: null,
        cards: 0,
        unavailable: gone,
      };
    }
    const reason = summary.unavailable
      ? `${record.name} went away during this turn: the session is unavailable until it is back (or move it here).`
      : null;
    const turn: Turn = {
      ...base,
      status: summary.unavailable ? 'interrupted' : summary.state,
      steps: finalSteps(null),
      endedAt: services.now().getTime(),
      error: summary.unavailable ? reason : summary.state === 'failed' ? (summary.error ?? 'the turn failed') : null,
    };
    await store.saveTurn(turn);
    await saveRunsOn(services, owner, session.id, {
      ...record,
      engineSessionId: summary.engineSessionId ?? record.engineSessionId,
      reason,
    });
    await store.updateSession(session.id, { status: 'idle' });
    return turn;
  })();
  void work
    .then((turn) => {
      live.emit(runKey, { type: 'turn.ended', turn });
    })
    .catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: a turn on a peer’s engine failed to run');
      live.emit(runKey, {
        type: 'turn.ended',
        turn: { ...base, status: 'failed', endedAt: services.now().getTime(), error: 'the turn failed to run' },
      });
    })
    .finally(() => {
      live.release(runKey, session.id);
    });
}
