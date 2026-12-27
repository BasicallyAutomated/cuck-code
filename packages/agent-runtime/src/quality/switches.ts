/**
 * The round-two quality switches (docs/architecture/quality-program.md; A5.42): ONE flag per item of the program, so
 * every item can be measured against its own off arm (the end-task benchmark, A5.43) and retired when it loses. Pure.
 *
 * Every item is ON by default (2026-11-27). The tiers now record only where the
 * evidence came from, never whether an item runs:
 *  - `A`: strong outside evidence, low cost.
 *  - `B`: shipped on the program's own reasoning; the end-task benchmark (A5.43) could not yet separate it (its first
 *    tasks were too easy: 5/5 with and without), so it waited off for proof. Quality comes first and a local model's
 *    tokens are free, so it runs; the benchmark can still switch one off where it loses (its own arm, or a project's
 *    setting).
 *  - `C`: costly (machine time, extra attempts); on as well, the cost accepted for the quality.
 *
 * Precedence, switch by switch: the run's arm (`CUCK_QUALITY_ARM`, a benchmark run: no project setting is touched),
 * then the project's own setting (server/features/quality), then the default here.
 *
 * Every switch OFF is the code as it was before round two, exactly (verify-quality-seams.test.ts proves it on a
 * recorded turn): that arm is `QUALITY_ARMS.baseline`, the benchmark's "before" number (B0).
 */

export type QualityTier = 'A' | 'B' | 'C';

/** The lane that builds an item (the program's § 4), for the status line and the docs. */
export type QualityLane =
  | 'gate'
  | 'tests'
  | 'horizon'
  | 'context'
  | 'review'
  | 'hygiene'
  | 'claude'
  | 'k1'
  | 'k2'
  | 'k3'
  | 'select'
  | 'plan'
  | 'outcomes';

export interface QualityItem {
  /** The switch's key: stable (stored in project settings and benchmark arms), never renamed once shipped. */
  readonly key: string;
  /** The item's rank in the program (§ 1). */
  readonly rank: number;
  readonly tier: QualityTier;
  readonly on: boolean;
  readonly lane: QualityLane;
  /** What it does, one line (docs and the settings view; the person-facing words are the copy catalog's). */
  readonly what: string;
}

/** The items, in rank order. A new item is a new row; a retired one is deleted with its code (§ 3.6). */
export const QUALITY_ITEMS = [
  {
    key: 'syntaxGate',
    rank: 1,
    tier: 'A',
    on: true,
    lane: 'gate',
    what: 'an edit whose result does not parse is refused before it lands',
  },
  {
    key: 'defaultDone',
    rank: 1,
    tier: 'A',
    on: true,
    lane: 'gate',
    what: 'a project with no definition of done gets the implicit one: typecheck the touched workspace and test the changed files',
  },
  {
    key: 'stopGate',
    rank: 1,
    tier: 'A',
    on: true,
    lane: 'gate',
    what: 'a turn that ends with a failing required check is sent back (at most 3 times), never reported done',
  },
  {
    key: 'testProtect',
    rank: 2,
    tier: 'A',
    on: true,
    lane: 'tests',
    what: 'existing tests, acceptance and spec files are read-only while implementing (changed only through propose_test_change)',
  },
  {
    key: 'assertionFlags',
    rank: 2,
    tier: 'A',
    on: true,
    lane: 'tests',
    what: 'a diff that removes or weakens an assertion is flagged to the reviewer and in test protection’s turn-end message',
  },
  {
    key: 'reproFirst',
    rank: 3,
    tier: 'B',
    on: true,
    lane: 'tests',
    what: 'a bug fix starts with a repro test that must fail on the pre-fix tree',
  },
  {
    key: 'diffReviewer',
    rank: 4,
    tier: 'B',
    on: true,
    lane: 'review',
    what: 'a fresh-context reviewer reads the diff (never the transcript), and a refute pass keeps only real findings',
  },
  {
    key: 'fileStateLedger',
    rank: 5,
    tier: 'A',
    on: true,
    lane: 'horizon',
    what: 'files created, modified, examined or deleted, each with why, kept outside summaries and in every handoff',
  },
  {
    key: 'sessionStart',
    rank: 5,
    tier: 'A',
    on: true,
    lane: 'horizon',
    what: 'a session starts from the plan, the handoff, the git log and a smoke check (a red one is the first task)',
  },
  {
    key: 'sessionEnd',
    rank: 5,
    tier: 'A',
    on: true,
    lane: 'horizon',
    what: 'a session ends with a verified milestone, a commit or checkpoint, a progress note with evidence and a clean tree',
  },
  {
    key: 'acceptanceList',
    rank: 5,
    tier: 'B',
    on: true,
    lane: 'horizon',
    what: 'the JSON acceptance list is enforced: only mark_passing flips an item, and it runs the item’s verify',
  },
  {
    key: 'execPlan',
    rank: 5,
    tier: 'B',
    on: true,
    lane: 'horizon',
    what: 'the plan document keeps Progress, Decision Log, Surprises and Outcomes; a handoff without Progress is refused',
  },
  {
    key: 'masking',
    rank: 6,
    // Tier A since 2026-11-23: wave 1's bench measured tier A at 2.4x the tokens of baseline, and Inkling at 64K overflowed
    // mid-turn with the gates on; SWE-agent (last 5 whole 18.0 vs full 15.0) and arXiv 2508.21433 (half the cost, same
    // solve rate) back masking as the pair the gates ship with, above all on local models.
    tier: 'A',
    on: true,
    lane: 'context',
    what: 'tool results older than the last five in a turn are stubbed with how to re-open them (errors never)',
  },
  {
    key: 'recitation',
    rank: 6,
    tier: 'B',
    on: true,
    lane: 'context',
    what: 'a short trailer at the end of context each step: the plan step, open acceptance items, time and budget',
  },
  {
    key: 'claudeCodeHooks',
    rank: 7,
    tier: 'A',
    on: true,
    lane: 'claude',
    what: 'a Claude Code run gets generated hooks that call back into the app, so every switched-on item reaches it',
  },
  {
    key: 'liveAnchors',
    rank: 8,
    tier: 'B',
    on: true,
    lane: 'k1',
    what: 'search hits resolve to the current file text at their anchored symbol or lines, never index-time snippets',
  },
  {
    key: 'branchOverlay',
    rank: 9,
    tier: 'B',
    on: true,
    lane: 'k1',
    what: 'files changed in the session’s worktree or branch shadow the base index',
  },
  {
    key: 'sessionMap',
    rank: 10,
    tier: 'B',
    on: true,
    lane: 'k3',
    what: 'a small reference-ranked map of the focus area at session start',
  },
  {
    key: 'contextualHeaders',
    rank: 12,
    tier: 'B',
    on: true,
    lane: 'k2',
    what: 'a short model-written line per indexed chunk, cached by content hash',
  },
  {
    key: 'bestOfNOnFailure',
    rank: 13,
    tier: 'C',
    on: true,
    lane: 'select',
    what: 'best-of-N in lanes, ranked by a critic, for a task whose first attempt failed',
  },
  {
    key: 'bestOfNHard',
    rank: 13,
    tier: 'C',
    on: true,
    lane: 'select',
    what: 'best-of-N for tasks judged hard before any attempt',
  },
  {
    key: 'planningRequired',
    rank: 14,
    tier: 'B',
    on: true,
    lane: 'plan',
    what: 'a multi-file change needs a short plan with the test proving each step, checked by a critic',
  },
  {
    key: 'diffCap',
    rank: 15,
    tier: 'B',
    on: true,
    lane: 'hygiene',
    what: 'a diff over about 400 changed lines is asked to split into stacked steps, each with its own proof',
  },
  {
    key: 'duplication',
    rank: 15,
    tier: 'B',
    on: true,
    lane: 'hygiene',
    what: 'copied code is flagged with the existing helper named',
  },
  {
    key: 'mutationFeedback',
    rank: 15,
    tier: 'B',
    on: true,
    lane: 'hygiene',
    what: 'surviving mutants are fed back to the test writer',
  },
  {
    key: 'propertyTests',
    rank: 15,
    tier: 'B',
    on: true,
    lane: 'hygiene',
    what: 'property tests are asked for on pure logic',
  },
  {
    key: 'runnerOutput',
    rank: 15,
    tier: 'A',
    on: true,
    lane: 'hygiene',
    what: 'test and shell output is a summary with grep-able ERROR lines; the full log goes to a file',
  },
  {
    key: 'mutationLateGate',
    rank: 15,
    tier: 'C',
    on: true,
    lane: 'hygiene',
    what: 'mutation testing in the late gate (machine time)',
  },
  {
    key: 'outcomes',
    rank: 16,
    tier: 'B',
    on: true,
    lane: 'outcomes',
    what: 'merge rate, reverts and later fix-ups feed learned routing and the check budget',
  },
  {
    key: 'entropyPass',
    rank: 16,
    tier: 'B',
    on: true,
    lane: 'outcomes',
    what: 'a recurring clean-up pass: duplicates, stale docs, a quality grade per area',
  },
] as const satisfies readonly QualityItem[];

export type QualitySwitchKey = (typeof QUALITY_ITEMS)[number]['key'];
export type QualitySwitches = Readonly<Record<QualitySwitchKey, boolean>>;

export const QUALITY_SWITCH_KEYS: readonly QualitySwitchKey[] = QUALITY_ITEMS.map((item) => item.key);

export const isQualitySwitchKey = (value: string): value is QualitySwitchKey =>
  (QUALITY_SWITCH_KEYS as readonly string[]).includes(value);

export const qualityItem = (key: QualitySwitchKey): QualityItem =>
  QUALITY_ITEMS.find((item) => item.key === key) as QualityItem;

const fill = (value: (item: QualityItem) => boolean): QualitySwitches =>
  Object.freeze(Object.fromEntries(QUALITY_ITEMS.map((item) => [item.key, value(item)]))) as QualitySwitches;

/** The tiered defaults: what a project with no setting of its own runs. */
export const QUALITY_DEFAULTS: QualitySwitches = fill((item) => item.on);

/** Every switch off: the code exactly as before round two. */
export const QUALITY_ALL_OFF: QualitySwitches = fill(() => false);

/** The tools whose quality switch is on (a tool with none is always offered): what a turn and a lent run see. */
export function switchedOn<T extends { readonly qualitySwitch?: QualitySwitchKey }>(
  tools: readonly T[],
  switches: QualitySwitches,
): readonly T[] {
  return tools.filter((tool) => tool.qualitySwitch === undefined || switches[tool.qualitySwitch]);
}

/** The knowledge mode a benchmark arm may pin (K3 stores it per project: Off, Map only, Full). */
export type QualityKnowledgeMode = 'off' | 'map' | 'full';
export const QUALITY_KNOWLEDGE_MODES = ['off', 'map', 'full'] as const satisfies readonly QualityKnowledgeMode[];

/** A benchmark arm (§ 3.2): a switch set passed to a run through `CUCK_QUALITY_ARM` (JSON), never stored. */
export interface QualityArm {
  /** The arm's name in the report (`baseline`, `defaults`, `-syntaxGate`, `+diffReviewer`). */
  readonly name: string;
  /** Only the switches the arm pins; the rest come from the project, then the defaults. */
  readonly switches: Partial<QualitySwitches>;
  readonly knowledgeMode: QualityKnowledgeMode | null;
}

/** The environment variable a benchmark run carries its arm in. */
export const QUALITY_ARM_ENV = 'CUCK_QUALITY_ARM';

/**
 * The switches on before every item was turned on (2026-11-27): tier A and best-of-N on a failed task. A proof of
 * something else that drives a scripted model (a stand-in vendor that cannot answer a reviewer, a critic or a plan
 * gate) runs on this arm, so it proves its own behaviour; the full set is proven in the benchmark's real runs.
 */
const TIER_A_KEYS: ReadonlySet<string> = new Set<QualitySwitchKey>([
  'syntaxGate',
  'defaultDone',
  'stopGate',
  'testProtect',
  'assertionFlags',
  'fileStateLedger',
  'sessionStart',
  'sessionEnd',
  'masking',
  'claudeCodeHooks',
  'bestOfNOnFailure',
  'runnerOutput',
]);

/** The standard arms: B0 is `baseline`; screening is `allOn` minus one and `baseline` plus one (§ 3.4). */
export const QUALITY_ARMS = {
  baseline: { name: 'baseline', switches: QUALITY_ALL_OFF, knowledgeMode: null },
  defaults: { name: 'defaults', switches: QUALITY_DEFAULTS, knowledgeMode: null },
  allOn: { name: 'allOn', switches: fill(() => true), knowledgeMode: null },
  tierA: { name: 'tierA', switches: fill((item) => TIER_A_KEYS.has(item.key)), knowledgeMode: null },
} as const satisfies Readonly<Record<string, QualityArm>>;

/** `allOn` with one switch off (leave-one-out screening). */
export const leaveOneOut = (key: QualitySwitchKey): QualityArm => ({
  name: `-${key}`,
  switches: { ...QUALITY_ARMS.allOn.switches, [key]: false },
  knowledgeMode: null,
});

/** `baseline` with one switch on (add-one screening). */
export const addOne = (key: QualitySwitchKey): QualityArm => ({
  name: `+${key}`,
  switches: { ...QUALITY_ALL_OFF, [key]: true },
  knowledgeMode: null,
});

/** Only the known switch keys with boolean values (a stored row or an arm may carry stale or foreign keys). */
export function cleanQualitySwitches(raw: unknown): Partial<QualitySwitches> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<QualitySwitchKey, boolean>> = {};
  for (const [key, value] of Object.entries(raw))
    if (isQualitySwitchKey(key) && typeof value === 'boolean') out[key] = value;
  return out;
}

/**
 * The arm in `CUCK_QUALITY_ARM`: a JSON object `{name?, switches?, knowledgeMode?}`, or a standard arm's name
 * (`baseline`, `defaults`, `allOn`). Null when it is unset; an unreadable value is an error (a benchmark run that
 * silently ran the wrong arm would be a wrong number, not a failed run).
 */
export function parseQualityArm(raw: string | undefined | null): QualityArm | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const text = raw.trim();
  if (text in QUALITY_ARMS) return QUALITY_ARMS[text as keyof typeof QUALITY_ARMS];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${QUALITY_ARM_ENV} is neither an arm name nor JSON`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`${QUALITY_ARM_ENV} must be a JSON object`);
  const record = parsed as Record<string, unknown>;
  const switches = record['switches'] ?? {};
  if (typeof switches !== 'object' || Array.isArray(switches))
    throw new Error(`${QUALITY_ARM_ENV}: switches must be an object`);
  const unknown = Object.keys(switches).filter((key) => !isQualitySwitchKey(key));
  if (unknown.length > 0) throw new Error(`${QUALITY_ARM_ENV}: unknown switches ${unknown.join(', ')}`);
  const mode = record['knowledgeMode'] ?? null;
  if (mode !== null && !(QUALITY_KNOWLEDGE_MODES as readonly unknown[]).includes(mode))
    throw new Error(`${QUALITY_ARM_ENV}: knowledgeMode must be off, map or full`);
  const name = typeof record['name'] === 'string' && record['name'] !== '' ? record['name'] : 'custom';
  return { name, switches: cleanQualitySwitches(switches), knowledgeMode: mode as QualityKnowledgeMode | null };
}

/** Where a resolved switch came from. */
export type QualitySource = 'arm' | 'project' | 'default';

export interface ResolvedQuality {
  readonly switches: QualitySwitches;
  readonly from: Readonly<Record<QualitySwitchKey, QualitySource>>;
  readonly arm: QualityArm | null;
}

/** The switches a run uses: the arm, then the project, then the default, switch by switch. */
export function resolveQualitySwitches(input: {
  readonly project?: Partial<QualitySwitches> | null;
  readonly arm?: QualityArm | null;
}): ResolvedQuality {
  const arm = input.arm ?? null;
  const project = input.project ?? {};
  const switches: Partial<Record<QualitySwitchKey, boolean>> = {};
  const from: Partial<Record<QualitySwitchKey, QualitySource>> = {};
  for (const item of QUALITY_ITEMS) {
    const key: QualitySwitchKey = item.key;
    const pinned = arm?.switches[key];
    const own = project[key];
    if (pinned !== undefined) {
      switches[key] = pinned;
      from[key] = 'arm';
    } else if (own !== undefined) {
      switches[key] = own;
      from[key] = 'project';
    } else {
      switches[key] = QUALITY_DEFAULTS[key];
      from[key] = 'default';
    }
  }
  return {
    switches: Object.freeze(switches) as QualitySwitches,
    from: Object.freeze(from) as Readonly<Record<QualitySwitchKey, QualitySource>>,
    arm,
  };
}

/** True when any of `keys` is on (a seam the loop skips entirely while all of its switches are off). */
export const anyOn = (switches: QualitySwitches, keys: readonly QualitySwitchKey[]): boolean =>
  keys.some((key) => switches[key]);
