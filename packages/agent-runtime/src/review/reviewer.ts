/**
 * The fresh-context diff reviewer (A5.48; docs/architecture/code-review.md): round two's `ReviewPort`
 * (../quality/ports.ts), asked at a turn's end under the `diffReviewer` switch through `reviewStopGate`.
 *
 * What it reads, and only that: the task, the project's frozen spec and acceptance list, the diff of the files the
 * turn changed (./diff.ts, from the tool host), the verifier's checks and the assertion flags of the change. It never
 * reads the coder's transcript: its prompt has no place for one (./prompt.ts), and the proof asserts it on the
 * request. The session's latest finished turn is read for two facts only, neither of them sent to the model: where
 * this turn starts (findings are returned once per turn: again, they go to the person) and the coder's tier (the
 * reviewer runs one rung up).
 *
 * The steps: build the diff of the working tree against where the turn started (its checkpoint; HEAD without one),
 * so a commit made during the turn is still reviewed (nothing changed: no review, and the run is filed as `no-diff`
 * so the person sees it) → read the project's precision (./precision.ts: under the
 * floor the threshold rises) → one review call → drop findings below the threshold, outside the change, or already
 * returned this turn → the refute pass (./refute.ts; past its cap: `capped`) → the survivors go back to the coder.
 * Every finding and its fate goes to the host's `ReviewSink` (the server's code-review store, where the person confirms or dismisses it).
 *
 * A review that cannot run (no answer, an unreadable one twice) THROWS: the stop gate then ends the turn not done,
 * never as passed (../quality/loop-seams.ts › askStopGates).
 */
import type { Tier, TierRequest } from '@cuckcode/model-routing';
import type { VerifierReport } from '../done/index.ts';
import type { ModelPort } from '../ports.ts';
import type { ReviewFinding, ReviewInput, ReviewPort } from '../quality/ports.ts';
import type { AgentSession, Turn } from '../types.ts';
import { changedLinesOf, changeOf, sidesOf, type Change } from './diff.ts';
import {
  meetsThreshold,
  NO_STATS,
  SEVERITIES,
  thresholdFor,
  type PrecisionSource,
  type Severity,
} from './precision.ts';
import { parseFindings, REVIEW_SYSTEM, reviewUserPrompt, type ParsedFinding, type ReviewBrief } from './prompt.ts';
import { anchored, MAX_REFUTED, refuteFindings, type AskModel, type JudgedFinding } from './refute.ts';

/** The reason the reviewer's calls carry (a host bills and routes them under it). */
export const DIFF_REVIEW_REASON = 'diff review';

const UP: Readonly<Record<Tier, Tier>> = {
  fast: 'standard',
  standard: 'strong',
  strong: 'frontier',
  frontier: 'frontier',
};

/** One rung above the coder's tier (a coder with no tier recorded: strong). */
export const oneRungUp = (tier: Tier | null): Tier => (tier === null ? 'strong' : UP[tier]);

export interface ReviewModelChoice {
  readonly tier: TierRequest | null;
  readonly modelId: string | null;
}

/** Who reviews: the default asks the router for one rung above the coder, by tier, so it picks the model. */
export type PickReviewModel = (input: {
  readonly session: AgentSession;
  readonly coderTier: Tier | null;
  readonly coderModelId: string | null;
}) => ReviewModelChoice;

export const pickOneRungUp: PickReviewModel = ({ coderTier }) => ({
  tier: { tier: oneRungUp(coderTier), reason: DIFF_REVIEW_REASON },
  modelId: null,
});

/** What a review came to: `reviewed`, or `no-diff` (the turn changed files, but their diff against its start is empty). */
export type ReviewOutcome = 'reviewed' | 'no-diff';

/** One review, whole, as the host keeps it. */
export interface ReviewRecord {
  readonly outcome: ReviewOutcome;
  readonly sessionId: string;
  readonly projectId: string;
  readonly task: string;
  /** The model that reviewed (from its answer), or null. */
  readonly modelId: string | null;
  readonly threshold: Severity;
  readonly diffChars: number;
  readonly truncated: boolean;
  /** Every finding the review produced, with what became of it. */
  readonly findings: readonly JudgedFinding[];
  /**
   * The coder's last words at this stop when a finding was filed as `repeated` (its reason for leaving it, say), for
   * the person; null otherwise. Never sent to a model.
   */
  readonly coderNote: string | null;
  readonly at: number;
}

export interface ReviewSink {
  recorded(record: ReviewRecord): Promise<void>;
}

/** What the review is built from (the shipped one: ./prompt.ts › ReviewBrief from the input and the change). */
export interface BriefInput {
  readonly input: ReviewInput;
  readonly change: Change;
  readonly threshold: Severity;
}

/** The pieces a verifier swaps for a mutant (the shipped reviewer swaps nothing). */
export interface ReviewDecisions {
  readonly brief: (input: BriefInput) => Promise<ReviewBrief>;
  readonly refute: typeof refuteFindings;
}

export interface DiffReviewerOptions {
  readonly pick?: PickReviewModel;
  readonly precision?: PrecisionSource | null;
  readonly sink?: ReviewSink | null;
  /** Whether to ask the harness's verifier for the checks when the caller has no report (default true). */
  readonly askVerifier?: boolean;
  readonly decide?: Partial<ReviewDecisions>;
}

const MAX_SIDE_FILE = 6_000;

async function readText(input: ReviewInput, path: string): Promise<string | null> {
  const host = input.ports.toolHost;
  if (host === null) return null;
  const read = await host.call({ tool: 'fs.read', input: { path } }, { signal: input.signal }).catch(() => null);
  if (read?.ok !== true || read.output.binary || read.output.content.trim() === '') return null;
  return read.output.content.slice(0, MAX_SIDE_FILE);
}

const checkLines = (report: VerifierReport | null): readonly string[] =>
  report === null
    ? []
    : [
        ...report.checksRun.map((check) => `${check.name}: ${check.ok ? 'passed' : 'FAILED'}`),
        ...report.checksSkipped.map((check) => `${check.name}: skipped (${check.reason})`),
      ];

/** The shipped brief: the task, spec, acceptance, checks, flags and diff. No transcript is read here. */
export async function briefFor({ input, change, threshold }: BriefInput, askVerifier = true): Promise<ReviewBrief> {
  const folder = input.harness?.dataFolder ?? null;
  const [spec, acceptance] =
    folder === null
      ? [null, null]
      : await Promise.all([readText(input, `${folder}/spec.md`), readText(input, `${folder}/acceptance.json`)]);
  const verifier =
    input.verifier ??
    (askVerifier && input.harness?.verifier
      ? await input.harness
          .verifier({ session: input.session, changedPaths: input.changedPaths, signal: input.signal })
          .catch(() => null)
      : null);
  const flags = change.files.flatMap((file) => {
    const { before, after } = sidesOf(file);
    return before === null ? [] : input.assertionFlagsOf({ path: file.path, before, after });
  });
  return {
    task: input.task,
    spec,
    acceptance,
    diff: change.text,
    truncated: change.truncated,
    checks: checkLines(verifier),
    flags,
    threshold,
  };
}

/** One call's text (and the model that answered), tools never offered. */
async function answer(
  model: ModelPort,
  session: AgentSession,
  choice: ReviewModelChoice,
  system: string,
  user: string,
  signal: AbortSignal,
): Promise<{ readonly text: string; readonly modelId: string | null }> {
  let text = '';
  let modelId: string | null = null;
  for await (const event of model.stream({
    ledger: session.ledger,
    tier: choice.tier,
    modelId: choice.modelId,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    tools: [],
    signal,
  })) {
    if (event.type === 'text.delta') text += event.text;
    else if (event.type === 'done') modelId = event.modelId;
  }
  return { text, modelId };
}

const words = (text: string): ReadonlySet<string> => new Set(text.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []);

function overlap(a: string, b: string): number {
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** The same finding again (a reworded one included): the same file, and the same words or the same place. */
export function sameFinding(a: ReviewFinding, b: ReviewFinding): boolean {
  if (a.path !== b.path) return false;
  const close = a.line !== null && b.line !== null && Math.abs(a.line - b.line) <= 3;
  const score = overlap(a.failure, b.failure);
  return score >= 0.5 || (close && score >= 0.25);
}

/** The session's latest finished turn (stores list no running turn), or null: the running turn's boundary. */
async function latestTurn(input: ReviewInput): Promise<Turn | null> {
  const turns = await input.ports.sessions.listTurns(input.session.id, { limit: 1 }).catch(() => []);
  return turns.at(-1) ?? null;
}

/** Why a finding is outside the change, for the person. */
const unanchoredReason = (fileInChange: boolean, lineReadable: boolean): string =>
  !fileInChange
    ? 'the file is not part of the change'
    : lineReadable
      ? 'the line is outside the change'
      : 'the line it names is not a line';

const MAX_REMEMBERED = 200;
const MAX_CODER_NOTE = 2_000;

export function createDiffReviewer(options: DiffReviewerOptions = {}): ReviewPort {
  const pick = options.pick ?? pickOneRungUp;
  const askVerifier = options.askVerifier ?? true;
  const decide: ReviewDecisions = {
    brief: (input) => briefFor(input, askVerifier),
    refute: refuteFindings,
    ...options.decide,
  };
  /** Findings already sent back, per turn: each goes back once; again, it goes to the person instead. */
  const returned = new Map<string, ReviewFinding[]>();

  return {
    async review(input) {
      if (input.signal.aborted || input.changedPaths.length === 0) return [];
      const change = await changeOf(input.ports.toolHost, input.changedPaths, input.signal, input.baseRef ?? null);
      const stats =
        (await options.precision?.read(input.session.projectId, input.signal).catch(() => NO_STATS)) ?? NO_STATS;
      const threshold = thresholdFor(stats);
      const record = async (fields: Pick<ReviewRecord, 'outcome' | 'modelId' | 'findings' | 'coderNote'>) => {
        await options.sink
          ?.recorded({
            ...fields,
            sessionId: input.session.id,
            projectId: input.session.projectId,
            task: input.task,
            threshold,
            diffChars: change.text.length,
            truncated: change.truncated,
            at: input.ports.clock.now(),
          })
          .catch(() => undefined);
      };
      if (change.files.length === 0 || change.text === '') {
        // Files were changed but there is no diff to read (changed and changed back, or nothing git or the reads
        // can show): no model call, but the run is filed, so a review that saw nothing is never silent.
        if (input.ports.toolHost !== null)
          await record({ outcome: 'no-diff', modelId: null, findings: [], coderNote: null });
        return [];
      }
      const brief = await decide.brief({ input, change, threshold });

      // Metadata, never sent to the model: where this turn starts, and the coder's tier as last recorded.
      const turn = await latestTurn(input);
      const coder = turn?.steps.filter((step) => step.kind === 'model').at(-1);
      const coderStep = coder?.kind === 'model' ? coder : null;
      const choice = pick({
        session: input.session,
        coderTier: coderStep?.tier ?? null,
        coderModelId: coderStep?.modelId ?? null,
      });
      const ask: AskModel = async (system, user, signal) =>
        (await answer(input.ports.model, input.session, choice, system, user, signal)).text;

      const user = reviewUserPrompt(brief);
      let first = await answer(input.ports.model, input.session, choice, REVIEW_SYSTEM, user, input.signal);
      let raw: readonly ParsedFinding[] | null = parseFindings(first.text);
      const aborted = (): boolean => input.signal.aborted;
      if (raw === null && !aborted()) {
        first = await answer(input.ports.model, input.session, choice, REVIEW_SYSTEM, user, input.signal);
        raw = parseFindings(first.text);
      }
      if (aborted()) return [];
      if (raw === null) throw new Error('the reviewer’s answer could not be read');

      // One key per running turn: the session, the turn before it, and this turn's input.
      const key = `${input.session.id}:${turn?.id ?? ''}:${input.task}`;
      const earlier = returned.get(key) ?? [];
      const spans = changedLinesOf(change.files);
      const judged: JudgedFinding[] = [];
      const candidates: ReviewFinding[] = [];
      for (const { finding, lineReadable } of raw) {
        if (!meetsThreshold(finding.severity, threshold))
          judged.push({ finding, fate: 'below-threshold', reason: `under the project's ${threshold} threshold` });
        else if (!anchored(finding, spans, lineReadable))
          judged.push({ finding, fate: 'unanchored', reason: unanchoredReason(spans.has(finding.path), lineReadable) });
        else if (earlier.some((before) => sameFinding(before, finding)))
          judged.push({ finding, fate: 'repeated', reason: 'returned earlier in this turn and still there' });
        else candidates.push(finding);
      }
      const severity = (finding: ReviewFinding) => SEVERITIES.indexOf(finding.severity);
      const ordered = [...candidates].sort((a, b) => severity(a) - severity(b));
      judged.push(
        ...(await decide.refute({ findings: ordered.slice(0, MAX_REFUTED), brief, ask, signal: input.signal })),
        ...ordered.slice(MAX_REFUTED).map((finding): JudgedFinding => ({
          finding,
          fate: 'capped',
          reason: `past the refute pass's cap of ${String(MAX_REFUTED)} (the most severe went first)`,
        })),
      );
      const survivors = judged.filter((entry) => entry.fate === 'returned').map((entry) => entry.finding);

      returned.set(key, [...earlier, ...survivors]);
      if (returned.size > MAX_REMEMBERED) returned.delete(returned.keys().next().value ?? key);
      const words = input.lastText?.trim() ?? '';
      const repeated = judged.some((entry) => entry.fate === 'repeated');
      await record({
        outcome: 'reviewed',
        modelId: first.modelId,
        findings: judged,
        coderNote: repeated && words !== '' ? words.slice(0, MAX_CODER_NOTE) : null,
      });
      return survivors;
    },
  };
}
