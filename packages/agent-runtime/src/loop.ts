/**
 * The turn loop (A2.2, A2.4, A2.5, A2.16, A2.31): history + the input → the model → each tool call it asked for
 * (validated, gated under the session's mode as it is NOW, journalled before it runs) → back to the model, until the
 * model ends the turn, the profile's step limit, a stop, a drain, or a failure.
 *
 * Every step is journalled, saved with the turn and told to the watcher. A turn the engine was stopped in (a crash,
 * or a drain for an update) is resumed from its journal: finished steps are kept as they were, a call that started
 * and never finished is reported as NOT re-run (never run twice), and a call that never started runs now.
 */
import { DEFAULT_COMPACTION, messageTokens, tokenRatio, type CompactionPolicy } from './compaction/index.ts';
import type { JournalPort } from './journal/types.ts';
import type { ReplayedTurn } from './journal/replay.ts';
import { appendResults, CUT_OFF_OUTCOME, parkedLastRound, specOf, stepMessages, toolResult } from './loop/history.ts';
import type { TurnIo } from './loop/io.ts';
import { drainCheckpoint, turnCheckpoint } from './loop/checkpoint.ts';
import { deliverAtBoundary, type BoundaryFn } from './loop/boundary.ts';
import { takeSteers, type SteerFn } from './loop/steer.ts';
import { TURN_END_REVIEW_TARGET } from './loop/activity.ts';
import { prepareTurn, type ModelInstructionsOf } from './loop/prepare.ts';
import {
  askToContinue,
  CONTINUE_PROMPT,
  cutCallOutcome,
  cutRoundCalls,
  isCutCall,
  MAX_OUTPUT_LIMIT_CONTINUES,
  outputLimitLine,
} from './loop/output-limit.ts';
import { chosenModel, offeredTools, streamRound, type ModelChoiceOf, type RetrieveFn } from './loop/request.ts';
import type { SessionToolsOf } from './loop/request.ts';
import { effectiveMode, reviewerLedger, Stopped, type ToolStep } from './loop/tool-step.ts';
import { hookedRunTool, promptStage, stopStage } from './hooks/stage.ts';
import { withEditDiagnostics } from './tools/lsp/after-edit.ts';
import type { BuiltinSkill } from './skills/builtin.ts';
import type { SkillSource } from './skills/library.ts';
import { changedSomething, endOfTask, finishCalled } from './done/turn-end.ts';
import { probesOf } from './done/probes.ts';
import { planStateOf, type Harness } from './planning/harness.ts';
import { isPlanWrite, offeredInMode } from './planning/policy.ts';
import { breakerForTurn, type LoopBreakerSource, type RoundCall } from './loop/loop-breaker.ts';
import { boundaryNotices, type BoundaryCache } from './tripwires/boundary.ts';
import { newWatch, rollingCheck, type SessionWatch } from './loop/watch.ts';
import { combineSections, toolSpecChars, type ContextSection } from './loop/context.ts';
import type { ModelContent, ModelMessage, RuntimePorts } from './ports.ts';
import { wordingFor } from './profiles/families.ts';
import type { SurfaceProfile } from './profiles/types.ts';
import type { ToolRules } from './tools/shared/rules.ts';
import type { AnyAgentTool, TurnView } from './tools/types.ts';
import type { InstructionBoundary } from './tools/instructions/lazy.ts';
import type { TierRequest } from '@cuckcode/model-routing';
import type { AgentSession, ModelStopReason, Step, StepToolCall, Turn, TurnFailureCode, TurnStatus } from './types.ts';
import {
  askStopGates,
  compactTurnRound,
  heldStep,
  holdBeforeTool,
  recordFileState,
  shapeRound,
} from './quality/loop-seams.ts';
import { notDoneLine, type QualityHooks } from './quality/ports.ts';
import { QUALITY_ALL_OFF, switchedOn } from './quality/switches.ts';

export type { TurnIo } from './loop/io.ts';

/** Asked at every step boundary; true pauses the turn there for the next engine (A2.2's draining). */
export interface DrainSignal {
  readonly requested: boolean;
}

export interface LoopDeps {
  readonly ports: RuntimePorts;
  readonly profile: SurfaceProfile;
  /** The tools this session is offered (the profile's folders, plus `find_tools`). */
  readonly tools: readonly AnyAgentTool[];
  /** The session's instructions (one section); `sections` adds the rest. */
  readonly system: (session: AgentSession) => string;
  readonly sections?: (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>;
  /** Extra instructions the person set for a model (./loop/prepare.ts): the turn's model's join the system prompt. */
  readonly modelInstructions?: ModelInstructionsOf;
  readonly journal?: JournalPort | null;
  readonly compaction?: CompactionPolicy;
  readonly drain?: DrainSignal;
  /** The tier each model call asks for (A2.32's router); default: the subagent spec's request. */
  readonly tier?: (session: AgentSession) => TierRequest | null;
  readonly modelId?: string | null;
  /** The rolling reviewer check's state, shared with the runtime's answers to the tool host. */
  readonly watch?: SessionWatch;
  /** Allow and deny rules (A2.14): a denial refuses before anything is asked, an allow skips the person's prompt. */
  readonly rules?: ToolRules;
  /** Tools registered for ONE session while it runs (A2.9: an agent-written tool is usable the moment it exists). */
  readonly sessionTools?: SessionToolsOf;
  /** The model and effort the person picked for this session (A2.17); wins over `modelId`. */
  readonly modelChoice?: ModelChoiceOf;
  /** Text recalled from memory for the turn's input (A2.18), added after the memory block. */
  readonly retrieve?: RetrieveFn;
  /** What arrived for the session since its last step (A2.22 test results, A2.23 peer messages): ./loop/boundary.ts. */
  readonly boundary?: BoundaryFn;
  /**
   * The person's messages sent while the turn runs (steering, ./loop/steer.ts): asked before each model call, each
   * lands once, in order, after the round's results. Absent: a message sent mid-turn waits for the next turn.
   */
  readonly steers?: SteerFn;
  /**
   * The plan store, the invariants, the tripwires' memory and the verifier (A2.24, A2.27–A2.29). Absent: no plan
   * is ever open, no tripwire fires and a finished task gets no `known_unknowns` part from the runtime.
   */
  readonly harness?: Harness;
  /** The session's skills (A5.1): a prompt `/name` loads one. The project's hooks come from `ports.hooks` (A5.2). */
  readonly skills?: SkillSource;
  /** The built-in skills the offered folders bring (./skills/builtin.ts): a plain request may trigger one. */
  readonly builtinSkills?: readonly BuiltinSkill[];
  /**
   * The lazy instruction layer (./tools/instructions/lazy.ts): at each step boundary, the nested instruction files
   * and conditional rules of the folders the step's calls reached, once per session. Absent: only the start's files.
   */
  readonly instructions?: InstructionBoundary;
  /**
   * Round two's quality seams (./quality; docs/architecture/quality-program.md): the gates before an edit, the stop
   * gates at the turn's end, the file-state ledger and what each model call is sent. Absent, or with every switch
   * off: none is asked, and the turn is exactly as before round two (verify-quality-seams.test.ts).
   */
  readonly quality?: QualityHooks;
  /**
   * The loop breaker's thresholds (./loop/loop-breaker.ts): a repeated call gets a note naming the next action, then
   * a held step or the turn's end; long reasoning that changes nothing lowers the effort for a step or two. Absent:
   * no breaker (the turn runs as before it). A function is asked at each turn's start (a project's protections):
   * null, or both halves off, is no breaker in that turn.
   */
  readonly loopBreaker?: LoopBreakerSource;
}

const NOT_DRAINING: DrainSignal = { requested: false };

/** Read afresh each time (a function, so a check made before an `await` is not taken as still true after it). */
const aborted = (signal: AbortSignal): boolean => signal.aborted;
const draining = (drain: DrainSignal): boolean => drain.requested;

/** Runs one turn of `session` to its end (or to a drain) and returns it as saved. `resume` continues a journalled one. */
export async function runTurn(
  deps: LoopDeps,
  session: AgentSession,
  input: string,
  io: TurnIo,
  signal: AbortSignal,
  resume: ReplayedTurn | null = null,
): Promise<Turn> {
  const { ports, profile } = deps;
  const journal = deps.journal ?? null;
  const drain = deps.drain ?? NOT_DRAINING;
  const watch = deps.watch ?? newWatch();
  const choice = chosenModel(session, deps.modelChoice, deps.modelId);
  const retrieve = deps.retrieve;
  const harness = deps.harness;
  const quality = deps.quality ?? null;
  const breaker = await breakerForTurn(deps.loopBreaker, session, signal);
  // The switches are read once a turn: a change in the project's settings takes effect at the next turn.
  const switches = quality === null ? QUALITY_ALL_OFF : await quality.switches(session, signal);
  // A tool of a switch that is off is not offered at all (every switch off: the tool list before round two).
  const tools = switchedOn(deps.tools, switches);
  // Plan mode is offered no write tool but the plan (A2.24): removed from what the model sees, not refused later.
  const startMode = (await effectiveMode(ports, session)).mode;
  const prepared = await prepareTurn(
    {
      ports,
      profile,
      tools: offeredInMode(startMode, tools),
      journal,
      compaction: deps.compaction ?? DEFAULT_COMPACTION,
      modelId: choice.modelId,
      sections: combineSections(deps.system, deps.sections),
      ...(deps.modelInstructions === undefined ? {} : { modelInstructions: deps.modelInstructions }),
      // A summary written this turn carries the file-state section (CONTEXT, A5.47) from HORIZON's ledger (A5.46).
      fileStateSection:
        quality !== null && switches.fileStateLedger
          ? { ledger: (sessionId: string) => quality.fileState.snapshot(sessionId) }
          : false,
      ...(retrieve === undefined
        ? {}
        : {
            recall: (current: AgentSession, asking: AbortSignal) =>
              retrieve(
                current,
                input,
                tools.map((tool) => tool.name),
                asking,
              ),
          }),
    },
    session,
    signal,
    resume === null,
  );
  // A `/name` skill, SessionStart and UserPromptSubmit hooks (A5.1, A5.2): ./hooks/stage.ts.
  const staged = await promptStage({
    hooks: ports.hooks ?? null,
    skills: deps.skills ?? null,
    builtins: deps.builtinSkills ?? [],
    session,
    prompt: input,
    first: resume === null && prepared.history.length === 0,
    runHooks: resume === null,
    signal,
  });
  // The turn's context (memories, briefs, recall: what may change between turns) leads the turn's own message, so the
  // system prompt and every earlier turn stay one byte-stable prefix for the prompt cache (./loop/context.ts).
  const opening: ModelContent[] = [
    ...(prepared.turnContext === '' ? [] : [{ type: 'text' as const, text: prepared.turnContext }]),
    { type: 'text', text: input },
    ...staged.extra,
  ];
  await deliverAtBoundary(deps.boundary, session, signal, [], opening);
  const messages: ModelMessage[] = [...prepared.history, { role: 'user', content: opening }];
  const steps: Step[] = resume === null ? [] : [...resume.steps];
  const recent: string[] = [];
  const now = (): number => ports.clock.now();
  const turnId = resume?.turnId ?? ports.newId();
  let turn: Turn = {
    id: turnId,
    sessionId: session.id,
    status: 'running',
    input,
    steps,
    startedAt: resume?.startedAt ?? now(),
    endedAt: null,
    error: null,
  };

  // The turn's rewind point: also what the stop gates diff the turn's change against (a commit hides nothing).
  let startCheckpoint: string | null = resume?.checkpointId ?? null;
  if (resume === null) {
    const checkpointId = await turnCheckpoint(ports, session, turnId, io, input);
    startCheckpoint = checkpointId;
    await journal?.append({ kind: 'turn.started', sessionId: session.id, turnId, input, checkpointId }, now());
  }
  await ports.sessions.saveTurn(turn);
  io.emit({ type: 'turn.started', turnId, sessionId: session.id });

  const finish = async (
    status: Exclude<TurnStatus, 'running'>,
    error: string | null = null,
    failureCode: TurnFailureCode | null = null,
  ): Promise<Turn> => {
    // A finished task always says what was not verified (A2.29), unless `finish_task` already said it this turn.
    if (
      status === 'done' &&
      harness !== undefined &&
      !parkedLastRound(steps) &&
      !finishCalled(steps) &&
      changedSomething(steps, (name) => offered().find((tool) => tool.name === name)?.readOnly ?? false)
    ) {
      const live = (await ports.sessions.getSession(session.id)) ?? session;
      await endOfTask({
        ports,
        harness,
        session: live,
        steps,
        changedPaths: [...changedPaths],
        emit: (part) => {
          io.emit({ type: 'part', turnId, part });
        },
        signal,
      }).catch(() => undefined);
    }
    turn = {
      ...turn,
      status,
      steps: [...steps],
      endedAt: now(),
      error,
      ...(failureCode === null ? {} : { failureCode }),
    };
    await journal?.append({ kind: 'turn.ended', sessionId: session.id, turnId, status, error }, now());
    await ports.sessions.saveTurn(turn);
    io.emit({ type: 'turn.ended', turn });
    return turn;
  };
  const pause = async (): Promise<Turn> => {
    await drainCheckpoint(ports, session, turnId);
    await journal?.append({ kind: 'turn.paused', sessionId: session.id, turnId, reason: 'drain' }, now());
    turn = { ...turn, steps: [...steps] };
    await ports.sessions.saveTurn(turn);
    return turn;
  };
  const push = async (step: Step): Promise<void> => {
    steps.push(step);
    await journal?.append({ kind: 'step', sessionId: session.id, turnId, step }, now());
    turn = { ...turn, steps: [...steps] };
    await ports.sessions.saveTurn(turn);
    io.emit({ type: 'step', turnId, step });
  };
  const offered = (): readonly AnyAgentTool[] => switchedOn(offeredTools(tools, deps.sessionTools, session), switches);
  /** Files this turn changed, for the task's end (A2.29). */
  const changedPaths = new Set<string>();
  const turnView: TurnView = {
    id: turnId,
    changedPaths: () => [...changedPaths],
    toolSteps: () => steps.filter((step) => step.kind === 'tool').length,
    probes: () =>
      probesOf(steps, (name, input) => {
        const tool = offered().find((candidate) => candidate.name === name);
        try {
          return tool?.machineOf?.(input);
        } catch {
          return undefined;
        }
      }),
  };
  const tripwireCache: BoundaryCache = { list: null };
  /**
   * The step boundary (A2.27): what the round touched brings in the instruction files of the folders it reached
   * (once per session), then fires the project's tripwires, all after its results.
   */
  const boundary = async (ran: readonly ToolStep[], results: ModelContent[]): Promise<void> => {
    if (deps.instructions !== undefined && ran.length > 0) {
      const calls = ran.map((step) => ({ tool: step.call.name, paths: step.paths, input: step.call.input }));
      const instructions = await deps.instructions.notices(session, calls, signal).catch(() => []);
      for (const text of instructions) results.push({ type: 'text', text });
    }
    if (harness === undefined) return;
    const notices = await boundaryNotices({
      ports,
      harness,
      session,
      calls: ran.map((step) => ({ tool: step.call.name, paths: step.paths, target: step.target })),
      cache: tripwireCache,
      signal,
    });
    for (const text of notices) results.push({ type: 'text', text });
  };
  let roundSteps: ToolStep[] = [];
  /** One call of the round whose model words were `intent`. */
  const runCall = async (call: StepToolCall, intent: string): Promise<readonly ModelContent[]> => {
    const started = now();
    // Round two: the syntax gate and test protection may refuse an edit before it runs (./quality/loop-seams.ts).
    const held =
      quality === null
        ? null
        : await holdBeforeTool(quality, switches, {
            ports,
            session,
            call,
            tool: offered().find((tool) => tool.name === call.name) ?? null,
            task: input,
            signal,
          });
    // A5.4: an edit's result also carries its files' diagnostics (./tools/lsp/after-edit.ts; on by default).
    const ran =
      held !== null
        ? heldStep(call, held)
        : await withEditDiagnostics(
            await hookedRunTool({
              ports,
              tools: offered(),
              rules: deps.rules,
              journal,
              session,
              call,
              io,
              turnId,
              signal,
              recent,
              task: input,
              watch,
              harness,
              turn: turnView,
              ...(deps.profile.unofferedTool === undefined ? {} : { unoffered: deps.profile.unofferedTool }),
            }),
            ports,
            signal,
          );
    roundSteps.push(ran);
    for (const path of ran.changed) changedPaths.add(path);
    const step: Step = {
      kind: 'tool',
      call: ran.call,
      outcome: ran.outcome,
      decision: ran.decision,
      index: steps.length,
      // Only the run: the time a person left an approval card open is the step's wait, not its duration.
      durationMs: Math.max(0, now() - started - (ran.waitMs ?? 0)),
    };
    await push(step);
    if (quality !== null)
      await recordFileState(quality, switches, {
        session,
        turnId,
        tool: ran.call.name,
        input: ran.call.input,
        ok: ran.outcome.ok,
        readOnly: ran.readOnly,
        paths: ran.paths,
        changed: ran.changed,
        intent,
      });
    recent.push(ran.line);
    if (recent.length > 20) recent.shift();
    if (!ran.readOnly) {
      const current = (await ports.sessions.getSession(session.id)) ?? session;
      await rollingCheck({
        watch,
        reviewer: ports.reviewer,
        clock: ports.clock,
        session: current,
        task: input,
        recent,
        ledger: reviewerLedger(current, ports.newId()),
        signal,
      });
    }
    return toolResult(call, ran.outcome);
  };

  if (staged.blocked !== null) return await finish('stopped', `a hook blocked the prompt: ${staged.blocked}`);
  /** Short system notes for the person, on the turn (`Turn.notes`, shown under the reply after the last step). */
  const noteForPerson = async (texts: readonly string[]): Promise<void> => {
    if (texts.length === 0) return;
    const notes = texts.map((text) => ({ text, afterStep: steps.length }));
    turn = { ...turn, notes: [...(turn.notes ?? []), ...notes] };
    await ports.sessions.saveTurn(turn);
  };
  /**
   * The loop breaker's look at a finished round (./loop/loop-breaker.ts): its notes for the person go on the turn
   * (`Turn.notes`, shown under the reply), its note for the model and its end are the caller's.
   */
  const breakLoops = async (
    live: AgentSession,
    ran: readonly ToolStep[],
    thinkingChars: number,
    tools: readonly AnyAgentTool[],
    text = '',
  ): Promise<{ modelNote: string | null; end: string | null }> => {
    if (breaker === null) return { modelNote: null, end: null };
    const seen = ran.map((step): RoundCall => {
      const tool = offered().find((candidate) => candidate.name === step.call.name);
      return {
        name: step.call.name,
        input: step.call.input,
        error: step.outcome.ok ? null : step.outcome.message,
        // A change: a file it changed, the plan put in front of the person, or any action that ran (a command):
        // never a read, nor a note of its own (a to-do list, a memory, a message).
        progress:
          step.changed.length > 0 ||
          (step.outcome.ok &&
            tool !== undefined &&
            (isPlanWrite(tool) || (!tool.readOnly && tool.effect !== 'memory'))),
        readOnly: step.readOnly,
      };
    });
    const verdict = breaker.afterRound({
      mode: (await effectiveMode(ports, live)).mode,
      chosen: choice.effort,
      thinkingChars,
      text,
      calls: seen,
      canForce: (name) => ports.model.toolChoice === true && tools.some((tool) => tool.name === name),
    });
    await noteForPerson(verdict.personNotes);
    return { modelNote: verdict.modelNote, end: verdict.end };
  };
  /** A call the output limit cut (./loop/output-limit.ts): never run, its result says why and what to do instead. */
  const refuseCut = async (call: StepToolCall, tokens: number | null): Promise<ModelContent[]> => {
    const outcome = cutCallOutcome(tokens);
    await push({ kind: 'tool', call, outcome, decision: 'refused', index: steps.length, durationMs: 0 });
    return toolResult(call, outcome);
  };
  /** Output-limit hits in a row (reset by an answer that ended otherwise), and the last one's output tokens. */
  let limitHits = 0;
  let limitTokens: number | null = null;
  let stopBlocks = 0;
  /** How many times round two's stop gates sent this turn back (./quality/ports.ts › MAX_QUALITY_RETURNS). */
  let qualityReturns = 0;
  try {
    // A resumed turn: its own steps go back into the messages, and the round it was cut off in is completed.
    if (resume !== null) {
      // Its last round's unanswered calls are answered below (run, or reported cut off), never as "never ran".
      messages.push(...stepMessages(steps, { lastRoundOpen: true }));
      const lastModel = [...steps].reverse().find((step) => step.kind === 'model');
      if (lastModel?.kind === 'model') {
        const answered = new Set(steps.flatMap((step) => (step.kind === 'tool' ? [step.call.id] : [])));
        const pending = lastModel.toolCalls.filter((call) => !answered.has(call.id));
        const cutByLimit = lastModel.stopReason === 'max_tokens';
        if (cutByLimit && lastModel.toolCalls.length === 0) askToContinue(messages, lastModel.text);
        else if (lastModel.toolCalls.length === 0 || (lastModel.stopReason !== 'tool_use' && !cutByLimit)) {
          return await finishFor(lastModel.stopReason);
        }
        const results: ModelContent[] = [];
        roundSteps = [];
        for (const call of pending) {
          if (draining(drain)) return await pause();
          if (isCutCall(call)) results.push(...(await refuseCut(call, null)));
          else if (resume.cutOff.has(call.id)) {
            const step: Step = {
              kind: 'tool',
              call,
              outcome: CUT_OFF_OUTCOME,
              decision: 'refused',
              index: steps.length,
              durationMs: 0,
            };
            await push(step);
            results.push(...toolResult(call, CUT_OFF_OUTCOME));
          } else results.push(...(await runCall(call, lastModel.text)));
        }
        await boundary(roundSteps, results);
        // Results already in `messages` (from stepMessages) are followed by the ones just made.
        if (results.length > 0) appendResults(messages, results);
        if (parkedLastRound(steps)) return await finish('done');
      }
    }

    const modelRounds = steps.filter((step) => step.kind === 'model').length;
    // Real tokens per estimated token, from the last call's usage: when the turn compacts is judged in real tokens.
    let ratio = 1;
    for (let round = modelRounds; round < profile.maxStepsPerTurn; round += 1) {
      if (aborted(signal)) return await finish('stopped');
      if (draining(drain)) return await pause();
      const live = (await ports.sessions.getSession(session.id)) ?? session;
      // The person's messages sent while it worked land here, before this call and after the last round's results
      // (./loop/steer.ts): once each, in order, and kept on the turn for the next turns' history.
      const steered = await takeSteers(deps.steers, live, steps.length, signal, messages);
      if (steered.length > 0) {
        turn = { ...turn, steers: [...(turn.steers ?? []), ...steered] };
        await ports.sessions.saveTurn(turn);
      }
      // A tool the session wrote this turn is offered from the next call on (A2.9); the mode is read NOW, so a switch
      // to or from plan mode changes what is offered at the next call (A2.24).
      const tools = offeredInMode((await effectiveMode(ports, live)).mode, offered());
      const call = {
        modelId: choice.modelId,
        fixedChars: prepared.system.length + prepared.turnContext.length + toolSpecChars(prepared.specs),
      };
      // A turn too long for its window even masked: its older rounds are summarised first (../compaction/turn.ts).
      if (quality !== null)
        await compactTurnRound(
          quality,
          switches,
          ports,
          live,
          messages,
          prepared.history.length,
          call,
          signal,
          () => {
            io.emit({ type: 'activity', turnId, activity: { kind: 'compacting', at: now() } });
          },
          ratio,
        );
      // Round two: what this call is sent (old results masked, the recitation trailer); the history stays as it is.
      const sent =
        quality === null
          ? messages
          : await shapeRound(
              quality,
              switches,
              messages,
              {
                session: live,
                steps,
                startedAt: turn.startedAt,
                now: now(),
                signal,
                ...(harness === undefined ? {} : { planState: () => planStateOf(harness.planStore, ports, live) }),
              },
              call,
            );
      // The loop breaker may hold this call to one tool (offered alone), and may lower the effort for it.
      const forced = breaker?.forcedTool() ?? null;
      const effort = breaker === null ? choice.effort : breaker.effort(choice.effort);
      const answer = await streamRound(
        ports,
        {
          ledger: live.ledger,
          tier: deps.tier?.(live) ?? live.subagent?.tier ?? null,
          modelId: choice.modelId,
          ...(effort === null ? {} : { effort }),
          system: prepared.system,
          messages: sent,
          tools:
            forced !== null
              ? tools.filter((tool) => tool.name === forced).map((tool) => specOf(tool, wordingFor(prepared.family)))
              : tools.length === prepared.specs.length &&
                  tools.every((tool, at) => tool.name === prepared.specs[at]?.name)
                ? prepared.specs
                : tools.map((tool) => specOf(tool, wordingFor(prepared.family))),
          ...(forced === null ? {} : { toolChoice: { tool: forced } }),
          signal,
        },
        (event) => {
          io.emit({ ...event, turnId });
        },
        breaker?.thoughtLoops() ?? null,
      );
      const { text, thinking, thinkingMs, finished } = answer;
      ratio = tokenRatio(finished?.usage, messageTokens(sent, call.fixedChars)) ?? ratio;
      // Cut for a thought loop (./loop/thought-loop.ts): its step keeps what came before the loop and one copy; it is
      // saved as cut (`max_tokens`, no calls: the reply joins it to what follows, and a resumed turn continues it).
      // The person gets a note, the model is told what it repeated, and the turn goes on (or ends, at the last cut).
      if (answer.looped !== null && breaker !== null && !aborted(signal)) {
        await push({
          kind: 'model',
          index: steps.length,
          text,
          toolCalls: [],
          stopReason: 'max_tokens',
          modelId: null,
          tier: null,
          ...(thinking === '' ? {} : { thinking, ...(thinkingMs === null ? {} : { thinkingMs }) }),
        });
        const verdict = breaker.cutThought(effort, answer.looped);
        await noteForPerson(verdict.personNotes);
        if (verdict.end !== null) return await finish('interrupted', verdict.end);
        messages.push({ role: 'assistant', content: [{ type: 'text', text: text === '' ? '(cut off)' : text }] });
        messages.push({ role: 'user', content: [{ type: 'text', text: verdict.modelNote ?? CONTINUE_PROMPT }] });
        continue;
      }
      // A stream that ended without its `done` is a broken vendor answer: the turn fails, it does not loop. Stopped by
      // the person, it is the call cancelled: its step keeps what it wrote and thought so far.
      const stopReason: ModelStopReason = finished?.stopReason ?? (aborted(signal) ? 'cancelled' : 'error');
      // Cut at the output limit (./loop/output-limit.ts): the call being written is marked, never run.
      const cut = stopReason === 'max_tokens';
      const calls = cut ? cutRoundCalls(answer.calls, answer.drafting) : answer.calls;
      await push({
        kind: 'model',
        index: steps.length,
        text,
        toolCalls: calls,
        stopReason,
        modelId: finished?.modelId ?? null,
        tier: finished?.tier ?? null,
        ...(thinking === '' ? {} : { thinking, ...(thinkingMs === null ? {} : { thinkingMs }) }),
      });
      if (stopReason === 'cancelled' || aborted(signal)) return await finish('stopped');
      // The port could not run the call and said why (the person's picked model, nothing in its place): the turn ends
      // failed with its words, the steps before it kept.
      if (finished?.failure !== undefined)
        return await finish('failed', finished.failure.message, finished.failure.code);
      if (cut) {
        limitHits += 1;
        limitTokens = finished !== null && finished.usage.outputTokens > 0 ? finished.usage.outputTokens : null;
        if (limitHits > MAX_OUTPUT_LIMIT_CONTINUES) return await finish('interrupted', outputLimitLine(limitTokens));
        if (calls.length === 0) {
          await breakLoops(live, [], thinking.length, tools);
          askToContinue(messages, text);
          continue;
        }
      } else limitHits = 0;
      if (!cut && (calls.length === 0 || stopReason !== 'tool_use')) {
        // A Stop hook may send the model back to work (A5.2), a few times a turn at most.
        const again =
          stopReason === 'end_turn'
            ? await stopStage({
                hooks: ports.hooks ?? null,
                session,
                turnId,
                lastText: text,
                blocks: stopBlocks,
                signal,
              })
            : null;
        if (again === null) {
          // Round two's stop gates (the definition of done, the reviewer, the session's end): a failing one sends the
          // model back, at most MAX_QUALITY_RETURNS times; past that the turn ends NOT done, never as a success.
          if (stopReason === 'end_turn' && quality !== null) {
            // The stop gates can take a while (the diff reviewer is a model call of its own): the reply says so,
            // never "waiting for the model" over an answer that already finished (2026-11-29). Only when a gate
            // will run: with every switch off the turn's events stay exactly as before round two.
            const gating = quality.stopGates.some((gate) => switches[gate.switch]);
            if (gating)
              io.emit({
                type: 'activity',
                turnId,
                activity: { kind: 'reviewing', at: now(), target: TURN_END_REVIEW_TARGET },
              });
            const answer = await askStopGates(quality, switches, {
              ports,
              harness,
              session: live,
              task: input,
              turnId,
              steps,
              changedPaths: [...changedPaths],
              checkpointId: startCheckpoint,
              lastText: text,
              returns: qualityReturns,
              signal,
            }).finally(() => {
              if (gating) io.emit({ type: 'activity', turnId, activity: null });
            });
            if (answer.kind === 'halt') return await finish('interrupted', notDoneLine(answer.check));
            if (answer.kind === 'return') {
              qualityReturns += 1;
              messages.push({
                role: 'assistant',
                content: [{ type: 'text', text: text === '' ? '(finished)' : text }],
              });
              messages.push({ role: 'user', content: [{ type: 'text', text: answer.message }] });
              continue;
            }
          }
          return await finishFor(stopReason);
        }
        stopBlocks += 1;
        messages.push({ role: 'assistant', content: [{ type: 'text', text: text === '' ? '(finished)' : text }] });
        messages.push({ role: 'user', content: [{ type: 'text', text: again }] });
        continue;
      }
      const assistant: ModelContent[] = [];
      if (text !== '') assistant.push({ type: 'text', text });
      for (const call of calls) assistant.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      messages.push({ role: 'assistant', content: assistant });
      const results: ModelContent[] = [];
      roundSteps = [];
      for (const call of calls) {
        if (aborted(signal)) return await finish('stopped');
        if (draining(drain)) return await pause();
        results.push(...(isCutCall(call) ? await refuseCut(call, limitTokens) : await runCall(call, text)));
      }
      await boundary(roundSteps, results);
      await deliverAtBoundary(deps.boundary, session, signal, calls, results);
      const broken = await breakLoops(live, roundSteps, thinking.length, tools, text);
      if (broken.modelNote !== null) results.push({ type: 'text', text: broken.modelNote });
      messages.push({ role: 'user', content: results });
      if (broken.end !== null) return await finish('interrupted', broken.end);
      // A question to the person parks the turn: the model waits for the answer, which arrives as the next turn's input.
      if (parkedLastRound(steps)) return await finish('done');
    }
    // The cap is a runaway guard, not the end of the work: the reply says it paused and how to carry on (2026-11-26:
    // test 4b's build ended at 200 steps, 11 of its 13 plan steps done, as an error).
    return await finish(
      'interrupted',
      `this reply used its ${String(profile.maxStepsPerTurn)} steps and paused here; send "continue" to carry on from ` +
        'where it stopped (the plan, the files and the work so far are kept)',
    );
  } catch (error) {
    if (error instanceof Stopped || aborted(signal)) return await finish('stopped');
    return await finish('failed', error instanceof Error ? error.message : 'the turn failed');
  }

  async function finishFor(stopReason: ModelStopReason): Promise<Turn> {
    if (stopReason === 'end_turn') return finish('done');
    if (stopReason === 'max_tokens') return finish('interrupted', outputLimitLine(null));
    if (stopReason === 'cancelled') return finish('stopped');
    return finish('failed', `the model stopped: ${stopReason}`);
  }
}
