/**
 * What comes back from a pass is the SCRIPT's word (it runs in a sandbox the host does not trust): every need is
 * re-read field by field here before the host acts on it, and its loop path checked against the loops' maximums
 * (A4g.1: a loop cannot run past its max, whatever the program in the sandbox does). Two steps with one key, a round
 * at or past its loop's max, a max over the ceiling or a loop whose max changed between steps: refused.
 */
import { TASK_DIFFICULTIES, TIERS, type TaskDifficulty, type Tier } from '@cuckcode/model-routing';
import { MAX_FOR_EACH_ITEMS, MAX_LOOP_ROUNDS } from './driver.ts';
import {
  LOOP_KINDS,
  type LoopKind,
  type LoopReport,
  type LoopSegment,
  type StepPath,
  type WorkflowNeed,
  type WorkflowRefusal,
} from './types.ts';

const ID = /^[A-Za-z0-9_.-]{1,80}$/;
/** A workflow's name (the server's rule) and an output's. */
export const WORKFLOW_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const OUTPUT_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_VALUE = 64 * 1024;

/** A JSON value of at most 64 KiB, copied; undefined when it is not one. */
function jsonValue(value: unknown): unknown {
  try {
    const text = JSON.stringify(value ?? null);
    return text.length > MAX_VALUE ? undefined : (JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}
const MAX_TEXT = 64 * 1024;
const MAX_DEPTH = 8;

/** A step's key: its loops' ids and rounds, then its own id (the driver computes the same). */
export const stepKey = (path: StepPath, id: string): string =>
  [...path.map((segment) => `${segment.id}#${String(segment.round)}`), id].join('/');

/** A loop's own key (one loop instance: its outer path and its id), for the max-changed check. */
const loopKey = (path: StepPath, depth: number): string => {
  const outer = path.slice(0, depth);
  const segment = path[depth];
  return stepKey(outer, segment?.id ?? '');
};

type Raw = Readonly<Record<string, unknown>>;
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value.length <= MAX_TEXT ? value : null);
const optionalText = (value: unknown): string | null | undefined =>
  value === null || value === undefined ? null : (text(value) ?? undefined);

const refusal = (code: WorkflowRefusal['code'], stepKeyOf: string | null, detail: string): WorkflowRefusal => ({
  code,
  stepKey: stepKeyOf,
  detail,
});

/** Ceiling for a loop kind's declared max. */
const ceilingOf = (loop: LoopKind): number => (loop === 'for-each' ? MAX_FOR_EACH_ITEMS : MAX_LOOP_ROUNDS);

function readPath(value: unknown): StepPath | string {
  if (!Array.isArray(value) || value.length > MAX_DEPTH) return `a step path is at most ${String(MAX_DEPTH)} loops`;
  const path: LoopSegment[] = [];
  for (const raw of value as readonly unknown[]) {
    if (!isRaw(raw)) return 'a loop segment is an object';
    const loop = raw['loop'];
    const id = raw['id'];
    const round = raw['round'];
    const max = raw['max'];
    if (typeof loop !== 'string' || !(LOOP_KINDS as readonly string[]).includes(loop)) return 'unknown loop form';
    if (typeof id !== 'string' || !ID.test(id)) return 'a loop id is 1-80 letters, digits, _ . -';
    if (typeof round !== 'number' || !Number.isInteger(round) || round < 0) return 'a loop round is a whole number';
    if (typeof max !== 'number' || !Number.isInteger(max)) return 'a loop max is a whole number';
    path.push({ loop: loop as LoopKind, id, round, max });
  }
  return path;
}

/** One raw need, read; or why it is not one. */
export function readNeed(raw: unknown): WorkflowNeed | WorkflowRefusal {
  if (!isRaw(raw)) return refusal('bad-need', null, 'a need is an object');
  const id = raw['id'];
  if (typeof id !== 'string' || !ID.test(id))
    return refusal('bad-need', null, 'a step id is 1-80 letters, digits, _ . -');
  const path = readPath(raw['path']);
  if (typeof path === 'string') return refusal('bad-need', id, path);
  const key = stepKey(path, id);
  switch (raw['kind']) {
    case 'agent': {
      const prompt = text(raw['prompt']);
      const system = optionalText(raw['system']);
      const reason = optionalText(raw['reason']);
      const tier = raw['tier'] ?? null;
      const difficulty = raw['difficulty'] ?? null;
      if (prompt === null || prompt.trim() === '') return refusal('bad-need', key, 'an agent step needs a prompt');
      if (system === undefined || reason === undefined) return refusal('bad-need', key, 'a text field is too long');
      if (tier !== null && (typeof tier !== 'string' || !(TIERS as readonly string[]).includes(tier)))
        return refusal('unknown-tier', key, `no tier called ${JSON.stringify(tier)}`);
      if (
        difficulty !== null &&
        (typeof difficulty !== 'string' || !(TASK_DIFFICULTIES as readonly string[]).includes(difficulty))
      )
        return refusal('unknown-tier', key, `no difficulty called ${JSON.stringify(difficulty)}`);
      return {
        kind: 'agent',
        id,
        path,
        prompt,
        system,
        reason,
        tier: tier as Tier | null,
        difficulty: difficulty as TaskDifficulty | null,
      };
    }
    case 'verify': {
      const command = raw['command'];
      if (
        !Array.isArray(command) ||
        command.length === 0 ||
        command.length > 64 ||
        !command.every((part) => text(part) !== null)
      )
        return refusal('bad-need', key, 'a check is a command of 1 to 64 strings');
      const cwd = optionalText(raw['cwd']);
      const timeout = raw['timeoutSeconds'] ?? null;
      if (cwd === undefined) return refusal('bad-need', key, 'the folder is too long');
      if (timeout !== null && (typeof timeout !== 'number' || !(timeout > 0 && timeout <= 3600)))
        return refusal('bad-need', key, 'a check times out after 1 to 3600 seconds');
      return { kind: 'verify', id, path, command: command as string[], cwd, timeoutSeconds: timeout };
    }
    case 'ask': {
      const question = text(raw['question']);
      const choices = raw['choices'] ?? [];
      if (question === null || question.trim() === '') return refusal('bad-need', key, 'a question needs its text');
      if (!Array.isArray(choices) || choices.length > 12 || !choices.every((choice) => text(choice) !== null))
        return refusal('bad-need', key, 'at most 12 choices, each text');
      return { kind: 'ask', id, path, question, choices: choices as string[] };
    }
    case 'wait': {
      const ms = raw['ms'];
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > 24 * 3600_000)
        return refusal('bad-need', key, 'a wait is 0 ms to a day');
      return { kind: 'wait', id, path, ms };
    }
    case 'call': {
      const workflow = raw['workflow'];
      if (typeof workflow !== 'string' || !WORKFLOW_NAME.test(workflow))
        return refusal('bad-need', key, 'a call names a workflow of this project');
      const args = jsonValue(raw['args']);
      if (args === undefined) return refusal('bad-need', key, 'a call’s arguments are JSON of at most 64 KiB');
      return { kind: 'call', id, path, workflow, args };
    }
    case 'output': {
      const name = raw['name'];
      if (typeof name !== 'string' || !OUTPUT_NAME.test(name) || id !== `out.${name}`)
        return refusal('bad-need', key, 'an output is named with 1-64 letters, digits, _ and -');
      const value = jsonValue(raw['value']);
      if (value === undefined) return refusal('bad-need', key, 'an output’s value is JSON of at most 64 KiB');
      return { kind: 'output', id, path, name, value };
    }
    default:
      return refusal('bad-need', key, 'unknown step kind');
  }
}

/** Loop maximums seen so far in a run, per loop instance (the max must not change between its steps). */
export type LoopMaxes = Map<string, number>;

/** The need's loops, checked: a declared max within the ceiling, the round below it, the max unchanged. */
export function checkLoops(need: WorkflowNeed, maxes: LoopMaxes): WorkflowRefusal | null {
  const key = stepKey(need.path, need.id);
  for (const [depth, segment] of need.path.entries()) {
    const ceiling = ceilingOf(segment.loop);
    if (segment.max < 1 || segment.max > ceiling)
      return refusal(
        'loop-max-missing',
        key,
        `loop ${segment.id} declares max ${String(segment.max)} (1 to ${String(ceiling)})`,
      );
    if (segment.round >= segment.max)
      return refusal(
        'loop-over-max',
        key,
        `loop ${segment.id} is at round ${String(segment.round + 1)} of ${String(segment.max)}`,
      );
    const instance = loopKey(need.path, depth);
    const seen = maxes.get(instance);
    if (seen !== undefined && seen !== segment.max)
      return refusal(
        'loop-max-changed',
        key,
        `loop ${segment.id} changed its max from ${String(seen)} to ${String(segment.max)}`,
      );
    maxes.set(instance, segment.max);
  }
  return null;
}

/** A pass's loop reports, read (only well-formed ones are kept). */
export function readLoopReports(value: unknown): readonly LoopReport[] {
  if (!Array.isArray(value)) return [];
  const reports: LoopReport[] = [];
  for (const raw of (value as readonly unknown[]).slice(0, 1000)) {
    if (!isRaw(raw)) continue;
    const path = readPath(raw['path']);
    const { loop, id, rounds, max, stopped, stuck } = raw;
    if (typeof path === 'string' || typeof loop !== 'string' || !(LOOP_KINDS as readonly string[]).includes(loop))
      continue;
    if (typeof id !== 'string' || typeof rounds !== 'number' || typeof max !== 'number' || typeof stuck !== 'boolean')
      continue;
    if (stopped !== 'condition' && stopped !== 'max-rounds' && stopped !== 'converged' && stopped !== 'items-done')
      continue;
    reports.push({ loop: loop as LoopKind, id, path, rounds, max, stopped, stuck });
  }
  return reports;
}
