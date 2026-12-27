/**
 * `createRuntime(ports, profile)`: the one agent behind both surfaces. It owns the catalogue, session creation (modes
 * clamped to the person's ceiling, a subagent's never above its parent's), mode switches (passed on to the tool host),
 * turns and their journal (resume after a restart, drain before one), rewind, the visible starting context, and it
 * answers the tool host's permission requests (`auto` → the reviewer first, else the person).
 */
import type { TierRequest } from '@cuckcode/model-routing';
import { DEFAULT_COMPACTION, type CompactionPolicy } from './compaction/index.ts';
import { clampMode, subagentMode, withinCeiling } from './gate.ts';
import { answerHost } from './gate/host.ts';
import { replayTurn } from './journal/replay.ts';
import type { JournalPort } from './journal/types.ts';
import { runTurn, type LoopDeps, type TurnIo } from './loop.ts';
import { parkedLastRound } from './loop/history.ts';
import { activityIo, reviewerWithActivity } from './loop/activity.ts';
import { combineSections, type ContextSection, type StartingContext } from './loop/context.ts';
import { compactNow, prepareTurn, type CompactNowResult } from './loop/prepare.ts';
import { chosenModel } from './loop/request.ts';
import { newWatch } from './loop/watch.ts';
import { effectiveMode } from './loop/tool-step.ts';
import { resolveHarness, type Harness, type HarnessOptions } from './planning/harness.ts';
import { offeredInMode } from './planning/policy.ts';
import type { JsonSchema, RuntimePorts } from './ports.ts';
import type { SurfaceProfile } from './profiles/types.ts';
import { createCatalogue, type ToolCatalogue } from './tools/catalogue.ts';
import { createToolRules, type ToolRuleSpecs, type ToolRules } from './tools/shared/rules.ts';
import type { AnyAgentTool, StandardSchemaV1, ToolSet } from './tools/types.ts';
import type { AgentSession, LedgerContext, Mode, ModeCeiling, SubagentSpec, Turn } from './types.ts';
import { createSkillToolSet, withSkillSection } from './skills/tool.ts';
import { createScheduleToolSet } from './tools/schedule/index.ts';
import { withProcessExits } from './tools/shell/exits.ts';
import type { SkillSource } from './skills/library.ts';

export interface RuntimeOptions {
  /** The host's Standard Schema → JSON Schema conversion (zod: `z.toJSONSchema`). */
  readonly jsonSchemaOf: (schema: StandardSchemaV1) => JsonSchema;
  /** The session's instructions (one section of the starting context). Default empty. */
  readonly system?: (session: AgentSession) => string;
  /** The rest of the starting context: instruction files, the brief, the handoff (A2.17, A2.31). */
  readonly sections?: (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>;
  /**
   * Extra instructions the person set for a model (2026-11-26): the turn's model's are added to its system
   * prompt, after everything else. Absent: none.
   */
  readonly modelInstructions?: LoopDeps['modelInstructions'];
  /** Allow and deny rules (A2.14): tools, groups, families and command patterns; a denial wins. */
  readonly rules?: ToolRuleSpecs;
  /** The model and effort a session uses (A2.17); absent: the router's choice. */
  readonly modelChoice?: LoopDeps['modelChoice'];
  /** Tools a session registered for itself (A2.9); looked up again every model call. */
  readonly sessionTools?: LoopDeps['sessionTools'];
  /** Per-turn retrieval from memory (A2.18): text added to the turn's system prompt. */
  readonly retrieve?: LoopDeps['retrieve'];
  /** Tool sets a host adds beside the registered folders (a test's, a plugin's). */
  readonly extraToolSets?: readonly ToolSet[];
  /** The turn journal (A2.2): without one a crash loses the running turn and nothing is resumed. */
  readonly journal?: JournalPort | null;
  readonly compaction?: CompactionPolicy;
  /** The tier each model call asks for (A2.32's router). */
  readonly tier?: (session: AgentSession) => TierRequest | null;
  /** The model the person picked, per session (null: the router's choice). */
  readonly modelFor?: (session: AgentSession) => string | null;
  /** What reaches a session at each step boundary (test results, peer messages): the host's inbox. */
  readonly boundary?: LoopDeps['boundary'];
  /** The person's messages sent while a turn runs (steering): each lands before the next model call, once. */
  readonly steers?: LoopDeps['steers'];
  /**
   * Planning mode's store, the project's invariants, the tripwires' memory and the verifier (A2.24, A2.27–A2.29).
   * Absent: plans in memory, no invariant, no tripwire text, no verifier (a finished task says so).
   */
  readonly harness?: HarnessOptions;
  /**
   * The session's skills library (A5.1): listed by description in the starting context, loaded by `use_skill`, and
   * run by a prompt's `/name`. The project's hooks are a port (`ports.hooks`, A5.2).
   */
  readonly skills?: SkillSource;
  /** The lazy instruction layer (./tools/instructions/lazy.ts): nested files and conditional rules, at each step. */
  readonly instructions?: LoopDeps['instructions'];
  /** Round two's quality seams (./quality): absent, the loop asks none of them (the code as before round two). */
  readonly quality?: LoopDeps['quality'];
  /** The loop breaker's thresholds (./loop/loop-breaker.ts); absent: no breaker. */
  readonly loopBreaker?: LoopDeps['loopBreaker'];
}

export interface NewSession {
  readonly projectId: string;
  readonly title: string;
  readonly mode?: Mode;
  readonly ceiling: ModeCeiling;
}

export interface NewSubagent {
  readonly parent: AgentSession;
  readonly spec: SubagentSpec;
  /**
   * Another project the child works in (a cross-project child): set only by a crew after its host resolved the
   * project for the person (./subagents/crew.ts › CrossProjectPort), never from what a model asked. Absent: the
   * parent's project.
   */
  readonly projectId?: string;
}

export class ModeRefused extends Error {
  readonly ceiling: ModeCeiling;
  constructor(mode: Mode, ceiling: ModeCeiling) {
    super(`the ${mode} mode is above this session's ceiling (${ceiling.max}, set by ${ceiling.reason})`);
    this.name = 'ModeRefused';
    this.ceiling = ceiling;
  }
}

export interface AgentRuntime {
  readonly profile: SurfaceProfile;
  readonly catalogue: ToolCatalogue;
  /** The resolved harness: its plan store is the one the planning tools write and the gate reads. */
  readonly harness: Harness;
  /**
   * The tools a session's turn is offered, before its own registered ones: the profile's folders and every extra set
   * (a host's, the schedules', the skills'), plus `find_tools`. What an outside engine's run of the session is lent
   * is built from this list (the server's ../sessions/engine-run-tools.ts).
   */
  offeredTools(): readonly AnyAgentTool[];
  /** The allow and deny rules (A2.14) every tool call of its turns is held to; undefined when the host gives none. */
  readonly rules?: ToolRules | undefined;
  createSession(request: NewSession): Promise<AgentSession>;
  /** A subagent's session: its mode is the spec's, lowered to the parent's; it bills under its own context. */
  createSubagent(request: NewSubagent): Promise<AgentSession>;
  /**
   * Switches mid-session (§ Modes): a mode above the ceiling is REFUSED (`ModeRefused`); a subagent's is lowered to
   * its parent's. Takes effect at the next step, in this turn too. The tool host follows.
   */
  setMode(sessionId: string, mode: Mode, ceiling: ModeCeiling): Promise<AgentSession>;
  runTurn(sessionId: string, input: string, io: TurnIo, signal: AbortSignal): Promise<Turn>;
  /** Turns a stopped engine left open (crashed or drained), resumed one by one; `io` per turn. */
  resumeOpenTurns(ioFor: (turnId: string, sessionId: string) => TurnIo, signal: AbortSignal): Promise<readonly Turn[]>;
  /** Asks every running turn to pause at its next step boundary (an engine update); resolves when they have. */
  drain(): Promise<void>;
  /**
   * Rewinds the conversation to before `turnId` (A2.16): its checkpoint is restored (files) and it and every later
   * turn leave the history. Null when the turn has no checkpoint (nothing on disk is touched then).
   */
  rewind(
    sessionId: string,
    turnId: string,
  ): Promise<{ readonly restored: readonly string[]; readonly deleted: readonly string[] } | null>;
  /** What the next turn starts with (A2.31): the same build the turn sends. */
  startingContext(sessionId: string, signal: AbortSignal): Promise<StartingContext>;
  /**
   * A person's `/compact`: summarises everything but the newest turns now (the history's size does not matter),
   * journalled and reused like an automatic summary. `focus` steers it. Null when there is nothing to summarise.
   * The caller refuses while a turn of the session is running.
   */
  compact(sessionId: string, focus: string | null, signal: AbortSignal): Promise<CompactNowResult | null>;
}

export function createRuntime(ports: RuntimePorts, profile: SurfaceProfile, given: RuntimeOptions): AgentRuntime {
  const skills = given.skills;
  // The schedule tools come from the host's port (A5.5): offered exactly when it gives one.
  const scheduled: RuntimeOptions =
    ports.schedules === undefined || ports.schedules === null
      ? given
      : { ...given, extraToolSets: [...(given.extraToolSets ?? []), createScheduleToolSet(ports.schedules)] };
  // The built-in skills the offered folders bring (./skills/builtin.ts): listed, loadable and triggered with them.
  const builtins = (scheduled.extraToolSets ?? []).flatMap((set) => set.builtinSkills ?? []);
  const options: RuntimeOptions =
    skills === undefined && builtins.length === 0
      ? scheduled
      : {
          ...scheduled,
          extraToolSets: [...(scheduled.extraToolSets ?? []), createSkillToolSet(skills ?? null, builtins)],
          sections: withSkillSection(given.sections, skills ?? null, builtins),
        };
  const harness = resolveHarness(options.harness);
  const catalogue = createCatalogue(
    { ports, jsonSchemaOf: options.jsonSchemaOf, harness },
    options.extraToolSets ?? [],
  );
  const system = options.system ?? (() => '');
  const journal = options.journal ?? null;
  const compaction = options.compaction ?? DEFAULT_COMPACTION;
  // A host's own tool sets are offered beside the profile's folders: it added them for this runtime.
  const folders = [...profile.toolFolders, ...(options.extraToolSets ?? []).map((set) => set.folder)];
  const tools = (): ReturnType<ToolCatalogue['forFolders']> => catalogue.forFolders(folders);
  const drainState: { requested: boolean } = { requested: false };
  const running = new Map<string, Promise<Turn>>();
  const rules: ToolRules | undefined =
    options.rules === undefined ? undefined : createToolRules(options.rules, catalogue.tools);

  /** The ports as given (a turn's own wrap the reviewer: `run`). */
  const basePorts = ports;

  async function session(sessionId: string): Promise<AgentSession> {
    const found = await ports.sessions.getSession(sessionId);
    if (found === null) throw new Error(`no session ${sessionId}`);
    return found;
  }

  async function run(
    current: AgentSession,
    input: string,
    watcher: TurnIo,
    signal: AbortSignal,
    resume: ReturnType<typeof replayTurn>,
  ): Promise<Turn> {
    const watch = newWatch();
    // The turn says while the reviewer decides (./loop/activity.ts): its gate, rolling check and stop gates alike.
    const io = activityIo(watcher);
    const ports =
      basePorts.reviewer === null
        ? basePorts
        : {
            ...basePorts,
            reviewer: reviewerWithActivity(basePorts.reviewer, basePorts.clock, (activity) => {
              io.activity(activity);
            }),
          };
    const uninstall = ports.toolHost?.onPermissionRequest(
      answerHost({ ports, rules, current, io, task: input, watch, harness }),
    );
    await ports.sessions.updateSession(current.id, { status: 'running' });
    let paused = false;
    try {
      const turn = await runTurn(
        {
          ports,
          profile,
          tools: tools(),
          system,
          ...(options.sections === undefined ? {} : { sections: options.sections }),
          ...(options.modelInstructions === undefined ? {} : { modelInstructions: options.modelInstructions }),
          journal,
          compaction,
          drain: drainState,
          ...(options.tier === undefined ? {} : { tier: options.tier }),
          modelId: options.modelFor?.(current) ?? null,
          watch,
          harness,
          ...(rules === undefined ? {} : { rules }),
          ...(options.modelChoice === undefined ? {} : { modelChoice: options.modelChoice }),
          ...(options.retrieve === undefined ? {} : { retrieve: options.retrieve }),
          ...(options.sessionTools === undefined ? {} : { sessionTools: options.sessionTools }),
          // The host's boundary, with the exits of the session's background processes ahead of it (tools/shell/exits.ts).
          boundary: withProcessExits(ports.toolHost, options.boundary),
          ...(options.steers === undefined ? {} : { steers: options.steers }),
          ...(skills === undefined ? {} : { skills }),
          ...(builtins.length === 0 ? {} : { builtinSkills: builtins }),
          ...(options.instructions === undefined ? {} : { instructions: options.instructions }),
          ...(options.quality === undefined ? {} : { quality: options.quality }),
          ...(options.loopBreaker === undefined ? {} : { loopBreaker: options.loopBreaker }),
        },
        current,
        input,
        io,
        signal,
        resume,
      );
      // A drained turn (still `running`) and one waiting on the person's answer (`ask_user`) both park the session.
      paused = turn.status === 'running' || (turn.status === 'done' && parkedLastRound(turn.steps));
      return turn;
    } finally {
      uninstall?.();
      await ports.sessions.updateSession(current.id, { status: paused ? 'parked' : 'idle' });
    }
  }

  function track(turnKey: string, work: Promise<Turn>): Promise<Turn> {
    running.set(turnKey, work);
    return work.finally(() => running.delete(turnKey));
  }

  return {
    profile,
    catalogue,
    harness,
    offeredTools: tools,
    rules,
    async createSession(request) {
      const mode = clampMode(request.mode ?? profile.defaultMode, request.ceiling);
      return ports.sessions.createSession({
        projectId: request.projectId,
        profile: profile.name,
        mode,
        title: request.title,
        parentId: null,
        subagent: null,
      });
    },
    async createSubagent({ parent, spec, projectId }) {
      const mode = subagentMode(parent.mode, spec.mode);
      const session = await ports.sessions.createSession({
        projectId: projectId ?? parent.projectId,
        profile: parent.profile,
        mode,
        title: spec.title,
        parentId: parent.id,
        subagent: { ...spec, mode },
      });
      // The worker reads the person's "allow for the session" of its parent and theirs (./gate/approval-memory.ts).
      ports.approvals?.inherit(session.id, parent.id);
      return session;
    },
    async setMode(sessionId, mode, ceiling) {
      const current = await session(sessionId);
      if (!withinCeiling(mode, ceiling)) throw new ModeRefused(mode, ceiling);
      const parentMode =
        current.parentId === null ? null : ((await ports.sessions.getSession(current.parentId))?.mode ?? 'plan');
      const allowed = parentMode === null ? mode : subagentMode(parentMode, mode);
      if (ports.toolHost !== null) await ports.toolHost.setMode(allowed);
      return ports.sessions.updateSession(sessionId, { mode: allowed });
    },
    async runTurn(sessionId, input, io, signal) {
      if (drainState.requested) throw new Error('the engine is draining for a restart: start the turn on the next one');
      const current = await session(sessionId);
      return track(`new:${sessionId}:${ports.newId()}`, run(current, input, io, signal, null));
    },
    async resumeOpenTurns(ioFor, signal) {
      if (journal === null) return [];
      const turns: Turn[] = [];
      for (const open of await journal.openTurns()) {
        const replayed = replayTurn(await journal.forTurn(open.turnId));
        if (replayed === null || replayed.ended) continue;
        const current = await ports.sessions.getSession(open.sessionId);
        if (current === null) continue;
        turns.push(
          await track(open.turnId, run(current, replayed.input, ioFor(open.turnId, open.sessionId), signal, replayed)),
        );
      }
      return turns;
    },
    async drain() {
      drainState.requested = true;
      await Promise.allSettled([...running.values()]);
    },
    async rewind(sessionId, turnId) {
      if (journal === null) return null;
      const replayed = replayTurn(await journal.forTurn(turnId));
      const checkpointId = replayed?.sessionId === sessionId ? replayed.checkpointId : null;
      if (checkpointId === null || ports.checkpoints === null) return null;
      const restored = await ports.checkpoints.restore(checkpointId);
      await journal.append({ kind: 'rewind', sessionId, fromTurnId: turnId }, ports.clock.now());
      return restored;
    },
    async compact(sessionId, focus, signal) {
      const current = await session(sessionId);
      return compactNow(
        {
          ports,
          profile,
          tools: [],
          journal,
          compaction,
          modelId: null,
          sections: () => Promise.resolve([]),
          fileStateSection: true,
        },
        current,
        signal,
        focus,
      );
    },
    async startingContext(sessionId, signal) {
      const current = await session(sessionId);
      const prepared = await prepareTurn(
        {
          ports,
          profile,
          tools: offeredInMode((await effectiveMode(ports, current)).mode, tools()),
          journal,
          compaction,
          modelId: chosenModel(current, options.modelChoice, options.modelFor?.(current)).modelId,
          sections: combineSections(system, options.sections),
          ...(options.modelInstructions === undefined ? {} : { modelInstructions: options.modelInstructions }),
        },
        current,
        signal,
        false,
      );
      return prepared.context;
    },
  };
}

/**
 * The ledger context a new session bills under, for a store's `createSession`: `session` for a person's own,
 * `subagent` under the parent's session for a subagent (so its spend rolls up to the parent), and `task` when the
 * session works on a coding task (its spend rolls up to the feature).
 */
export function ledgerFor(
  id: string,
  projectId: string,
  parentId: string | null,
  taskId: string | null = null,
): LedgerContext {
  if (parentId !== null) return { kind: 'subagent', projectId, sessionId: parentId, subagentId: id };
  if (taskId !== null) return { kind: 'task', projectId, sessionId: id, taskId };
  return { kind: 'session', projectId, sessionId: id };
}
