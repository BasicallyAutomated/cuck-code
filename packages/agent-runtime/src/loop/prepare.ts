/**
 * What a turn sends before its first model call: the history (rewound turns left out, older ones replaced by their
 * one summary), the system prompt and the tool list, and the starting context that lists them. One function, used
 * by the turn and by `startingContext`, so what a person sees is what the model got.
 */
import {
  historyTokens,
  keptMessages,
  openHistory,
  parseFileSection,
  planCompaction,
  SUMMARY_SYSTEM,
  summaryMessages,
  summaryRequestText,
  withFileSection,
  type CompactionPlan,
  type CompactionPolicy,
} from '../compaction/index.ts';
import type { SessionHistoryView } from '../journal/replay.ts';
import { sessionHistory } from '../journal/replay.ts';
import type { JournalPort } from '../journal/types.ts';
import type { ModelMessage, ModelToolSpec, RuntimePorts } from '../ports.ts';
import type { FileStateEntry } from '../quality/ports.ts';
import { familyFor, wordingFor, type ModelFamilyProfile } from '../profiles/families.ts';
import { leanMemoryBlock, leanStartFor } from '../profiles/lean.ts';
import type { SurfaceProfile } from '../profiles/types.ts';
import { REPORT_ISSUE, REPORT_ISSUE_NOTE } from '../tools/capability-gaps/index.ts';
import type { AnyAgentTool } from '../tools/types.ts';
import { MODE_NAMES, type AgentSession, type Turn } from '../types.ts';
import { buildStartingContext, type ContextSection, type StartingContext } from './context.ts';
import { specOf } from './history.ts';
import { effectiveMode } from './tool-step.ts';
import { MODE_RULES } from '../gate.ts';

/** Where a summary's file-state section takes the summarised turns' files from (`PrepareDeps.fileStateSection`). */
export interface FileSectionSource {
  /**
   * The session's file-state ledger (HORIZON's `FileStatePort.snapshot`). Its entries for the summarised turns are
   * used when it has any (it also records shell moves); with none, or on a failed read, the tool calls are walked.
   */
  readonly ledger?: (sessionId: string) => Promise<readonly FileStateEntry[]>;
}

export interface PrepareDeps {
  readonly ports: RuntimePorts;
  readonly profile: SurfaceProfile;
  readonly tools: readonly AnyAgentTool[];
  readonly journal: JournalPort | null;
  readonly compaction: CompactionPolicy;
  /** The host's sections: instruction files, the brief, the handoff (A2.17/A2.31). */
  readonly sections: (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>;
  /** The model the person picked for the session, or null (the router's). A small one starts lean (../profiles/lean.ts). */
  readonly modelId: string | null;
  /**
   * Extra instructions the person set for a model (2026-11-26), or null for none: added to the system prompt as
   * the last instructions when `modelId` is that model. Absent: none for any model.
   */
  readonly modelInstructions?: ModelInstructionsOf;
  /**
   * Per-turn retrieval from memory (A2.18): text recalled for THIS turn's input, placed after the memory block.
   * Absent for `startingContext` (no input yet), so that list names only what every turn starts with.
   */
  readonly recall?: (session: AgentSession, signal: AbortSignal) => Promise<string | null>;
  /**
   * Round two (A5.47, under `fileStateLedger`, its own switch so a `masking` arm is not confounded by it): a summary
   * this turn writes ends with the files the summarised span touched (../compaction/index.ts › withFileSection), from
   * the source's ledger or else the tool calls, and an earlier summary's list is merged into it, never re-summarised.
   * Absent or false: the summary is the summariser's text alone, as before round two.
   */
  readonly fileStateSection?: boolean | FileSectionSource;
}

export interface Prepared {
  readonly history: readonly ModelMessage[];
  readonly system: string;
  /** What changed-or-may-change context goes with the turn's own message ('' for none): ./context.ts `turnContext`. */
  readonly turnContext: string;
  readonly specs: readonly ModelToolSpec[];
  readonly context: StartingContext;
  readonly family: ModelFamilyProfile;
  /** The turn ids the history holds whole (for a test, and the UI's "what it remembers"). */
  readonly turnIds: readonly string[];
}

/** Writes a summary with the fast tier; null when the call fails (the history is then sent as it is). */
async function summarise(
  ports: RuntimePorts,
  session: AgentSession,
  previous: string | null,
  turns: readonly Turn[],
  signal: AbortSignal,
  focus: string | null = null,
): Promise<string | null> {
  try {
    let summary = '';
    let ended = false;
    for await (const event of ports.model.stream({
      ledger: session.ledger,
      tier: { tier: 'fast', reason: 'compaction summary' },
      modelId: null,
      system: focus === null ? SUMMARY_SYSTEM : `${SUMMARY_SYSTEM} The person asks you to focus on: ${focus}`,
      messages: [{ role: 'user', content: [{ type: 'text', text: summaryRequestText(previous, turns) }] }],
      tools: [],
      signal,
    })) {
      if (event.type === 'text.delta') summary += event.text;
      if (event.type === 'done') ended = event.stopReason === 'end_turn' || event.stopReason === 'max_tokens';
    }
    return ended && summary.trim() !== '' ? summary.trim() : null;
  } catch {
    return null;
  }
}

const markOf = (compaction: SessionHistoryView['compaction']) =>
  compaction === null
    ? null
    : {
        turnId: compaction.throughTurnId,
        ...(compaction.throughStep === undefined ? {} : { step: compaction.throughStep }),
      };

/** The plan for `turns` under the compaction in force, with `policy`. */
function planFor(
  turns: readonly Turn[],
  policy: CompactionPolicy,
  compaction: SessionHistoryView['compaction'],
): CompactionPlan {
  const shrunk = new Set(compaction?.shrunk ?? []);
  return planCompaction(turns, policy, markOf(compaction), shrunk, compaction?.summary.length ?? null);
}

/** What follows the compaction in force, sent as it is when no new summary is written. */
const unchangedOf = (turns: readonly Turn[], compaction: SessionHistoryView['compaction']) =>
  openHistory(turns, markOf(compaction), new Set(compaction?.shrunk ?? []));

/**
 * Summarises `plan.summarise` (on top of `previous`), journals the result and returns it, or null when the summary
 * could not be written (nothing is journalled then). The file section is merged mechanically when `fileStateSection`
 * is on. The counts are the history a turn sends before (the summary in force and everything after it, as it is sent
 * now) and after (the new summary and the kept span): ../compaction/keep.ts › historyTokens.
 */
async function writeCompaction(
  deps: PrepareDeps,
  session: AgentSession,
  previous: string | null,
  plan: CompactionPlan,
  before: number,
  signal: AbortSignal,
  focus: string | null,
  trigger: 'manual' | 'automatic',
): Promise<{ readonly summary: string; readonly tokensBefore: number; readonly tokensAfter: number } | null> {
  const span = plan.summarise;
  const { ports } = deps;
  const source = deps.fileStateSection;
  const files = source === true || typeof source === 'object';
  // With the file section, the summariser is given the earlier PROSE only: the list is merged mechanically.
  const base = files && previous !== null ? parseFileSection(previous).prose : previous;
  const prose = await summarise(ports, session, base, span, signal, focus);
  const ledger =
    prose === null || typeof source !== 'object' || source.ledger === undefined
      ? null
      : await source.ledger(session.id).catch(() => null);
  const written = prose === null || !files ? prose : withFileSection(prose, previous, span, ledger);
  const through = plan.through;
  if (written === null || through === null || deps.journal === null) return null;
  const tokensBefore = before;
  const tokensAfter = historyTokens(written.length, plan.keep);
  await deps.journal.append(
    {
      kind: 'compaction',
      sessionId: session.id,
      throughTurnId: through.turnId,
      ...(through.step === undefined ? {} : { throughStep: through.step }),
      ...(plan.keep.shrunk.size === 0 ? {} : { shrunk: [...plan.keep.shrunk] }),
      summary: written,
      tokensBefore,
      tokensAfter,
      focus,
      trigger,
    },
    ports.clock.now(),
  );
  return { summary: written, tokensBefore, tokensAfter };
}

/** Under this many estimated tokens of history a person's `/compact` does nothing ("still short"). */
export const MANUAL_MIN_TOKENS = 1_000;

export interface CompactNowResult {
  /** The estimated tokens of the history the next turn would have sent before, and after, the summary (as sent). */
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  /** How many turns the summary now stands in for. */
  readonly summarisedTurns: number;
}

/**
 * A person's `/compact` (2026-11-24): the same compaction a turn does when the history outgrows its budget,
 * now, whatever the size: one summary of everything but the newest material (by size, the cut possibly inside a turn;
 * ../compaction/keep.ts) on top of the earlier summary, journalled and reused like an automatic one. What it keeps is
 * `keepRecentTokens` or a third of the history, whichever is less, so asking always shrinks it. `focus` steers the
 * summariser. The fixed block is untouched. Null when the history is under `MANUAL_MIN_TOKENS` (a summary would save
 * nothing) or the summary could not be written.
 */
export async function compactNow(
  deps: PrepareDeps,
  session: AgentSession,
  signal: AbortSignal,
  focus: string | null,
): Promise<CompactNowResult | null> {
  if (deps.journal === null) return null;
  const all = await deps.ports.sessions.listTurns(session.id, { limit: deps.profile.historyTurns });
  const view = sessionHistory(await deps.journal.forSession(session.id));
  const turns = all.filter((turn) => !view.rewound.has(turn.id));
  const earlier = view.compaction?.summary ?? null;
  const before = historyTokens(earlier === null ? null : earlier.length, unchangedOf(turns, view.compaction));
  if (before < MANUAL_MIN_TOKENS) return null;
  const keepRecentTokens = Math.min(deps.compaction.keepRecentTokens, Math.floor(before / 3));
  const plan = planFor(turns, { ...deps.compaction, budgetTokens: 0, keepRecentTokens }, view.compaction);
  if (plan.through === null) return null;
  const written = await writeCompaction(deps, session, earlier, plan, before, signal, focus, 'manual');
  if (written === null) return null;
  // Every turn the summary now covers, the one it ends inside included.
  const through = plan.through.turnId;
  return {
    tokensBefore: written.tokensBefore,
    tokensAfter: written.tokensAfter,
    summarisedTurns: turns.findIndex((turn) => turn.id === through) + 1,
  };
}

/** Extra instructions for a model, as the host keeps them (null: none). */
export type ModelInstructionsOf = (
  modelId: string,
  session: AgentSession,
  signal: AbortSignal,
) => Promise<string | null>;

/** The turn's model's extra instructions as an instructions section (in the system prompt), or none. */
async function modelInstructionsSection(
  deps: PrepareDeps,
  session: AgentSession,
  signal: AbortSignal,
): Promise<ContextSection[]> {
  if (deps.modelId === null || deps.modelInstructions === undefined) return [];
  // A failure to read them is no reason to stop the turn: it runs without them.
  const text = await deps.modelInstructions(deps.modelId, session, signal).catch(() => null);
  if (text === null || text.trim() === '') return [];
  return [{ kind: 'instructions', label: `Instructions for ${deps.modelId}`, text: text.trim(), shown: true }];
}

/** While `report_issue` is offered, the system prompt says when to use it (one short, byte-stable section). */
const issueNoteSection = (tools: readonly AnyAgentTool[]): ContextSection[] =>
  tools.some((tool) => tool.name === REPORT_ISSUE)
    ? [{ kind: 'instructions', label: 'Issues', text: REPORT_ISSUE_NOTE }]
    : [];

/** `compact`: a new turn may write a summary; a resume or a read only uses the one already journalled. */
export async function prepareTurn(
  deps: PrepareDeps,
  session: AgentSession,
  signal: AbortSignal,
  compact: boolean,
): Promise<Prepared> {
  const { ports } = deps;
  const all = await ports.sessions.listTurns(session.id, { limit: deps.profile.historyTurns });
  const view = deps.journal === null ? null : sessionHistory(await deps.journal.forSession(session.id));
  const turns = view === null ? all : all.filter((turn) => !view.rewound.has(turn.id));
  const compaction = view?.compaction ?? null;
  let summary = compaction?.summary ?? null;
  // Without a new summary, what follows the one in force is sent as it was (its stand-ins and all).
  const unchanged = unchangedOf(turns, compaction);
  let keep = unchanged;
  const plan = compact && deps.journal !== null ? planFor(turns, deps.compaction, compaction) : null;
  if (plan !== null && plan.through !== null) {
    const before = historyTokens(summary === null ? null : summary.length, unchanged);
    const written = await writeCompaction(deps, session, summary, plan, before, signal, null, 'automatic');
    if (written !== null) {
      summary = written.summary;
      keep = plan.keep;
    }
  }
  const family = familyFor(deps.modelId);
  const specs = deps.tools.map((tool) => specOf(tool, wordingFor(family)));
  const fixed = ports.memory === null ? null : await ports.memory.fixedBlock(session, signal);
  // A small model gets the block's first lines and where the rest is (HW §4, ../profiles/lean.ts).
  const memoryBlock = fixed !== null && leanStartFor({ id: deps.modelId }) ? leanMemoryBlock(fixed) : fixed;
  const recalled = deps.recall === undefined ? null : await deps.recall(session, signal);
  const { mode } = await effectiveMode(ports, session);
  const built = buildStartingContext({
    // Only plan mode withholds write tools outright, and only there did the agent guess wrong about its tools; every
    // other mode keeps the opening message exactly as it was.
    modeLine: mode === 'plan' ? `Current permission mode: ${MODE_NAMES[mode]}. ${MODE_RULES[mode]}` : null,
    memoryBlock,
    recalled,
    sections: [
      ...(await deps.sections(session, signal)),
      ...issueNoteSection(deps.tools),
      ...(await modelInstructionsSection(deps, session, signal)),
    ],
    family,
    summary,
    tools: specs,
  });
  return {
    history: [...(summary === null ? [] : summaryMessages(summary)), ...keptMessages(keep)],
    system: built.system,
    turnContext: built.turnContext,
    specs,
    context: built.context,
    family,
    turnIds: keep.turns.map((turn) => turn.id),
  };
}
