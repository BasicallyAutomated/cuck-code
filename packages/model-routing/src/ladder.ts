/**
 * The routing ladder (A2.39, § Choosing the model for each job): ONE ordered list of the models a project allows,
 * simplest first, most capable last. Each entry is a model plus an effort level, with a description and examples of
 * when to use it. A Fast router reads the list and assigns each task an entry (./ladder-router.ts); a failure moves the
 * task up ONE entry (`climbLadder`). Pure data and decisions, no I/O, so AutoHUB's LLM Chat Auto (C1c.8) reuses them.
 *
 * The tiers stay underneath: every entry's model sits in a tier (the catalogue's), the list never runs to a weaker
 * tier after a stronger one, Frontier keeps its three ways in and its caps, and a fallback inside a call still stays in
 * its tier (./chains.ts).
 */
import { hasCapabilities, isServiceModel, type Catalogue } from './catalogue.ts';
import { compareTiers } from './tiers.ts';
import type { FrontierEntry } from './tiers.ts';
import type { Capability, Tier } from './types.ts';

/** How hard the model should think: the same four words as a session's `/effort` (A2.17). */
export type LadderEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const LADDER_EFFORTS: readonly LadderEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface LadderEntry {
  /** Stable within the list (`sonnet-medium`): what a router answer, an agent's pick and a card name. */
  readonly id: string;
  readonly modelId: string;
  readonly effort: LadderEffort;
  /** When to use this entry, in a sentence: what the router reads first. */
  readonly description: string;
  /** Example tasks for this entry ("rename a prop across two files"). */
  readonly examples: readonly string[];
}

export interface Ladder {
  /** Simplest first. */
  readonly entries: readonly LadderEntry[];
}

/** Whether the router assigns every subagent an entry (`on`), or the agent picks one freely (`off`). */
export type RoutingMode = 'on' | 'off';
export const ROUTING_MODES: readonly RoutingMode[] = ['on', 'off'];

/** What moves a task up one entry. */
export type LadderFailure = 'verifier-failed' | 'supervisor-stuck' | 'review-rejected';
export const LADDER_FAILURES: readonly LadderFailure[] = ['verifier-failed', 'supervisor-stuck', 'review-rejected'];

/** Who chose the entry a task runs on. */
export type AssignmentSource = 'router' | 'agent' | 'person' | 'rule' | 'escalation';

export interface LadderAssignment {
  readonly entryId: string;
  /** 0-based position in the list. */
  readonly index: number;
  readonly modelId: string;
  readonly effort: LadderEffort;
  readonly tier: Tier;
  readonly source: AssignmentSource;
  /** The one line a crew card gives for it. */
  readonly reason: string;
  /** Failures so far on this task, by entry id (an escalation carries them up). */
  readonly failures: Readonly<Record<string, number>>;
}

export const LADDER_LIMITS = {
  entries: 12,
  idLength: 40,
  descriptionLength: 300,
  examples: 8,
  exampleLength: 160,
} as const;

const ID = /^[a-z0-9][a-z0-9-]*$/;

/** One problem with a list, said so a person can fix it. `index` is the entry's position, or null for the list. */
export interface LadderProblem {
  readonly index: number | null;
  readonly field: 'entries' | 'id' | 'modelId' | 'effort' | 'description' | 'examples' | 'order';
  readonly message: string;
}

/** Notes (never blocking): entries whose catalogue tier is below an earlier entry's. The list climbs in the person's order. */
export function ladderOrderNotes(entries: readonly LadderEntry[], catalogue: Catalogue): Map<number, string> {
  const notes = new Map<number, string>();
  let strongest: Tier | null = null;
  entries.forEach((entry, index) => {
    const model = catalogue.get(entry.modelId);
    if (model === undefined) return;
    if (strongest !== null && compareTiers(model.tier, strongest) < 0)
      notes.set(index, `Catalogued as ${model.tier}, after a ${strongest} entry; your order is kept.`);
    if (strongest === null || compareTiers(model.tier, strongest) > 0) strongest = model.tier;
  });
  return notes;
}

/** Everything wrong with a list; empty when it may be saved. */
export function validateLadder(entries: readonly LadderEntry[], catalogue: Catalogue): LadderProblem[] {
  const problems: LadderProblem[] = [];
  const add = (index: number | null, field: LadderProblem['field'], message: string): void => {
    problems.push({ index, field, message });
  };
  if (entries.length === 0) add(null, 'entries', 'The list needs at least one entry.');
  if (entries.length > LADDER_LIMITS.entries)
    add(null, 'entries', `The list holds at most ${String(LADDER_LIMITS.entries)} entries.`);
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (!ID.test(entry.id) || entry.id.length > LADDER_LIMITS.idLength)
      add(index, 'id', 'An id is lowercase letters, digits and dashes (at most 40).');
    else if (seen.has(entry.id)) add(index, 'id', `The id ${entry.id} is used twice.`);
    seen.add(entry.id);
    const model = catalogue.get(entry.modelId);
    if (model === undefined) add(index, 'modelId', 'This model is not in the catalogue.');
    else if (model.capabilities.includes('decision'))
      add(index, 'modelId', 'A decision model only answers choices; it cannot run a task.');
    else if (isServiceModel(model))
      add(index, 'modelId', 'An embedding or rerank model makes vectors or scores; it cannot run a task.');
    if (!LADDER_EFFORTS.includes(entry.effort)) add(index, 'effort', 'The effort is low, medium, high, xhigh or max.');
    const description = entry.description.trim();
    if (description === '' || description.length > LADDER_LIMITS.descriptionLength)
      add(index, 'description', 'A description is 1 to 300 characters: when to use this entry.');
    if (entry.examples.length > LADDER_LIMITS.examples)
      add(index, 'examples', `At most ${String(LADDER_LIMITS.examples)} examples.`);
    if (entry.examples.some((example) => example.trim() === '' || example.length > LADDER_LIMITS.exampleLength))
      add(index, 'examples', 'An example is 1 to 160 characters.');
    // The order is the person's (2026-11-24):
    // a tier out of order is a note in the editor (`ladderOrderNotes`), never a reason to refuse or ignore the list.
  });
  return problems;
}

/** The shipped list: what a project gets until it writes its own. */
export const DEFAULT_LADDER: Ladder = {
  entries: [
    entry('haiku-low', 'anthropic/claude-haiku-5-5', 'low', 'Look things up and make mechanical edits.', [
      'find where a function is called',
      'rename a prop across two files',
      'summarise a log',
    ]),
    entry(
      'sonnet-medium',
      'anthropic/claude-sonnet-5-5',
      'medium',
      'A contained change in a few files, with its tests.',
      ['add a field to a form and its validation', 'fix a failing unit test', 'write tests for one module'],
    ),
    entry(
      'sonnet-high',
      'anthropic/claude-sonnet-5-5',
      'high',
      'Verify finished work, research, or check a risky action.',
      ['check that a change does what its task asked', 'compare two libraries for a job', 'review a push or a deploy'],
    ),
    entry(
      'opus-high',
      'anthropic/claude-opus-5-5',
      'high',
      'Hard coding: across modules, concurrency, security, schema.',
      ['change a database migration and its callers', 'fix a race between two workers', 'plan an ordinary feature'],
    ),
    entry('opus-max', 'anthropic/claude-opus-5-5', 'max', 'A hard bug the entry below already failed on.', [
      'a deadlock that survived one fix',
      'a real merge conflict across modules',
    ]),
    entry(
      'fable-high',
      'anthropic/claude-fable-5-1',
      'high',
      'Frontier: only a twice-failed hard bug or a large plan.',
      ['plan a change across several lanes'],
    ),
  ],
};

function entry(
  id: string,
  modelId: string,
  effort: LadderEffort,
  description: string,
  examples: readonly string[],
): LadderEntry {
  return { id, modelId, effort, description, examples };
}

export const tierOfEntry = (value: LadderEntry, catalogue: Catalogue): Tier | null =>
  catalogue.get(value.modelId)?.tier ?? null;

/** What gates the entries a task may be given: Frontier's ways in and the strongest tier it may use. */
export interface LadderGate {
  /** How Frontier was opened to this task, when it was (a person, a large plan; a twice-failed Strong is counted). */
  readonly frontierEntry?: FrontierEntry | null;
  /** The strongest tier this work may use. */
  readonly cap?: Tier;
  /**
   * Why an entry's model may not be used for this work (its vendor blocked, the AI policy: A4b.1, A4b.4), or null.
   * A blocked entry is not open: the router's or agent's pick of it is skipped with a note, and escalation climbs past it.
   */
  readonly blocked?: (modelId: string) => string | null;
  /**
   * What the task needs its model to take (`images` for a design or screenshot task): an entry whose model lacks one is
   * not open, so neither the router, the agent's pick, the rules nor a climb lands it on a model that cannot read it.
   */
  readonly needs?: readonly Capability[];
}

/** Whether a task may run on this entry: its model is known, within the cap, and Frontier only through a way in. */
export function entryOpen(value: LadderEntry, catalogue: Catalogue, gate: LadderGate): boolean {
  const tier = tierOfEntry(value, catalogue);
  if (tier === null) return false;
  if (gate.cap !== undefined && compareTiers(tier, gate.cap) > 0) return false;
  if ((gate.blocked?.(value.modelId) ?? null) !== null) return false;
  const model = catalogue.get(value.modelId);
  if (gate.needs !== undefined && model !== undefined && !hasCapabilities(model, gate.needs)) return false;
  return tier !== 'frontier' || (gate.frontierEntry ?? null) !== null;
}

/** The first open entry at or above a tier (what the rules give when no router or agent picked one). */
export function firstEntryAtTier(
  ladder: Ladder,
  catalogue: Catalogue,
  tier: Tier,
  gate: LadderGate = {},
): number | null {
  const open = ladder.entries.map((value, index) => ({ value, index }));
  const at = open.find(
    ({ value }) => entryOpen(value, catalogue, gate) && compareTiers(tierOfEntry(value, catalogue) ?? tier, tier) >= 0,
  );
  if (at !== undefined) return at.index;
  // Nothing that strong is open: the strongest open entry below it.
  const below = open.filter(({ value }) => entryOpen(value, catalogue, gate)).at(-1);
  return below?.index ?? null;
}

/** Builds an assignment for an entry. */
export function assignmentAt(
  ladder: Ladder,
  catalogue: Catalogue,
  index: number,
  source: AssignmentSource,
  reason: string,
  failures: Readonly<Record<string, number>> = {},
): LadderAssignment | null {
  const value = ladder.entries[index];
  if (value === undefined) return null;
  const tier = tierOfEntry(value, catalogue);
  if (tier === null) return null;
  return {
    entryId: value.id,
    index,
    modelId: value.modelId,
    effort: value.effort,
    tier,
    source,
    reason,
    failures,
  };
}
