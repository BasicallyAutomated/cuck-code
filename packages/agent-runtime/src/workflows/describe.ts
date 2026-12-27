/**
 * How a workflow works, in words, and the check that the words match the script (A4g.11). Every saved version carries
 * a description: what it does, the steps it names, what it fans out, what it waits on, what it changes and which
 * machines it uses. The runner reads the script's steps (its outline, read from the source without running it) and
 * flags every name in the description the script does not have; after a run, the steps that ran but the description
 * never mentions are flagged too. A flag is shown beside the version, never hidden: a description that lies about a
 * workflow is worse than none.
 *
 * The outline is read from string-literal step ids (`wf.agent('patch', …)`); a step whose id is built at run time
 * cannot be read ahead, so the outline says it is `dynamic` and the after-run check is the one that sees it.
 */
import type { StepRecord } from './types.ts';

export const OUTLINE_KINDS = [
  'agent',
  'verify',
  'ask',
  'call',
  'output',
  'repeat-until',
  'for-each',
  'every',
  'converge',
] as const;
export type OutlineKind = (typeof OUTLINE_KINDS)[number];

/** A version's description, as its author wrote it. */
export interface HowItWorks {
  /** What it does and why, in plain words. */
  readonly summary: string;
  /** The steps and loops it names, each with what it does. */
  readonly steps: readonly { readonly id: string; readonly says: string }[];
  /** The for-each loops it fans out over (their ids). */
  readonly fansOut: readonly string[];
  /** What it waits on: a question or an every-loop of its own (its id), or another workflow's output (`name:output`). */
  readonly waitsOn: readonly string[];
  /** What it changes: files, branches, records, in plain words. */
  readonly changes: string;
  /** Which machines it uses, in plain words (the placement policy it names is the version's `placement`). */
  readonly machines: string;
}

export const EMPTY_HOW: HowItWorks = { summary: '', steps: [], fansOut: [], waitsOn: [], changes: '', machines: '' };

/** The script's steps as its source names them. */
export interface ScriptOutline {
  readonly steps: ReadonlyMap<string, OutlineKind>;
  /** Some step's id is not a string literal: the outline cannot see it. */
  readonly dynamic: boolean;
}

export type DescriptionFlagCode =
  'no-description' | 'unknown-step' | 'not-a-fan-out' | 'unknown-wait' | 'undescribed-step' | 'dynamic-steps';

export interface DescriptionFlag {
  readonly code: DescriptionFlagCode;
  /** The name the flag is about (a step id, a wait), or null. */
  readonly id: string | null;
  readonly detail: string;
}

const METHOD: Readonly<Record<string, OutlineKind>> = {
  agent: 'agent',
  verify: 'verify',
  askHuman: 'ask',
  call: 'call',
  repeatUntil: 'repeat-until',
  forEach: 'for-each',
  every: 'every',
  converge: 'converge',
};
const LITERAL =
  /\.(agent|verify|askHuman|call|repeatUntil|forEach|every|converge|output)\(\s*(['"`])([^'"`$\\\n]{1,80})\2/g;
const ANY_CALL = /\.(agent|verify|askHuman|call|repeatUntil|forEach|every|converge|output)\(\s*([^\s)])/g;

/** The script's steps, read from its source (never run). */
export function scriptOutline(source: string): ScriptOutline {
  const steps = new Map<string, OutlineKind>();
  for (const match of source.matchAll(LITERAL)) {
    const method = match[1] ?? '';
    const id = match[3] ?? '';
    if (method === 'output') steps.set(`out.${id}`, 'output');
    else {
      const kind = METHOD[method];
      if (kind !== undefined && !steps.has(id)) steps.set(id, kind);
    }
  }
  let dynamic = false;
  for (const match of source.matchAll(ANY_CALL)) {
    const first = match[2] ?? '';
    if (first !== "'" && first !== '"' && first !== '`') dynamic = true;
    else if (first === '`') {
      const start = match.index + match[0].length;
      const rest = source.slice(start, start + 82);
      if (rest.includes('${')) dynamic = true;
    }
  }
  return { steps, dynamic };
}

const WAITABLE: ReadonlySet<OutlineKind> = new Set(['ask', 'every', 'call']);

/**
 * The description checked against the script: every name in it must be a step the script has (a fan-out must be a
 * for-each loop; a wait a question, an every-loop, a call or a declared output of another workflow). `waitsOnOutputs`
 * is the version's declared chain (`name:output` each).
 */
export function checkDescription(
  how: HowItWorks,
  outline: ScriptOutline,
  waitsOnOutputs: readonly string[] = [],
): readonly DescriptionFlag[] {
  const flags: DescriptionFlag[] = [];
  if (how.summary.trim() === '')
    flags.push({ code: 'no-description', id: null, detail: 'the version does not say how it works' });
  for (const step of how.steps) {
    if (!outline.steps.has(step.id))
      flags.push({
        code: 'unknown-step',
        id: step.id,
        detail: `the description names ${step.id}, which the script does not have`,
      });
  }
  for (const id of how.fansOut) {
    const kind = outline.steps.get(id);
    if (kind === undefined)
      flags.push({
        code: 'unknown-step',
        id,
        detail: `it says it fans out over ${id}, which the script does not have`,
      });
    else if (kind !== 'for-each')
      flags.push({ code: 'not-a-fan-out', id, detail: `${id} is a ${kind} step, not a for-each loop` });
  }
  for (const wait of how.waitsOn) {
    if (wait.includes(':')) {
      if (!waitsOnOutputs.includes(wait))
        flags.push({
          code: 'unknown-wait',
          id: wait,
          detail: `it says it waits on ${wait}, which the version does not declare`,
        });
      continue;
    }
    const kind = outline.steps.get(wait);
    if (kind === undefined || !WAITABLE.has(kind))
      flags.push({
        code: 'unknown-wait',
        id: wait,
        detail:
          kind === undefined
            ? `it says it waits on ${wait}, which the script does not have`
            : `${wait} is a ${kind} step, which waits on nothing`,
      });
  }
  const described = new Set([...how.steps.map((step) => step.id), ...how.fansOut, ...how.waitsOn]);
  for (const id of outline.steps.keys()) {
    if (!described.has(id))
      flags.push({
        code: 'undescribed-step',
        id,
        detail: `the script has ${id}, which the description does not mention`,
      });
  }
  if (outline.dynamic)
    flags.push({
      code: 'dynamic-steps',
      id: null,
      detail: 'some step ids are built at run time; the run checks those against the description',
    });
  return flags;
}

/** The step ids a run took (the last part of each key: `fix#2/patch` is `patch`) that the description never names. */
export function runFlags(how: HowItWorks, steps: readonly StepRecord[]): readonly DescriptionFlag[] {
  const described = new Set([...how.steps.map((step) => step.id), ...how.fansOut, ...how.waitsOn]);
  const seen = new Set<string>();
  const flags: DescriptionFlag[] = [];
  for (const step of steps) {
    const id = step.key.split('/').at(-1) ?? step.key;
    if (id === 'wait' || seen.has(id)) continue;
    seen.add(id);
    if (!described.has(id))
      flags.push({
        code: 'undescribed-step',
        id,
        detail: `the run took ${id}, which the description does not mention`,
      });
  }
  return flags;
}
