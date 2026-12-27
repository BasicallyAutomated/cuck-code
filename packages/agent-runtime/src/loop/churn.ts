/**
 * Activity without progress inside one turn (backlog mid-turn-loop-no-stall-flag): the loop breaker's trailing
 * detector (../supervisor/repeats.ts › trailingRepeat) sees the same call several times IN A ROW, and nothing saw a
 * turn that circles with other calls in between. "Long Research" (2026-12-09, Kimi K3.1 Pro in Plan mode) read
 * files, grepped and re-submitted the same plan until the person pressed Stop.
 *
 * The watch counts, since the turn last changed something (a file, a command that ran, a NEW plan):
 *  - the same call with the same input (`sameCall` times, anywhere in the stretch);
 *  - reads of one file (`sameFile` times, whatever the ranges: paging through a big file once stays under it);
 *  - one block of text the model wrote again and again (`sameText` times): a paragraph of its replies, or a line of
 *    the plans it submitted. A plan nearly the same as the last one (the loop breaker's `similarity`) is not a change.
 *
 * Measured on that turn (its saved steps; the backlog's 106/×12/×8 counted every call twice, once in the model's own
 * step and once in the tool's): 53 read_file over 39 files, the most-read file 6 times in six different ranges, the
 * same plan submitted 3 times and get_plan twice with the same input. That reading is how a plan is researched and
 * trips nothing; the limits sit at twice it and more, where no ordinary turn goes without changing anything.
 *
 * Pure state over the turn's rounds; the loop breaker owns it (its `repeats` half: the supervisor's "loops" switch).
 */
import { nearlySame, stableKey } from '../supervisor/repeats.ts';

export interface ChurnLimits {
  /** The same call with the same input this many times since the last change. */
  readonly sameCall: number;
  /** One file read this many times since the last change. */
  readonly sameFile: number;
  /** One block of the model's own text (a paragraph, a plan line) written this many times since the last change. */
  readonly sameText: number;
}

export const DEFAULT_CHURN: ChurnLimits = { sameCall: 4, sameFile: 12, sameText: 8 };

/** Blocks shorter than this are not counted: "Done.", a heading or a file name repeat in any honest work. */
export const MIN_BLOCK_CHARS = 40;

/** Calls that wait (asking again is waiting, not looping): never counted as the same call. */
const WAITS: ReadonlySet<string> = new Set([
  'check_approval',
  'get_test_run',
  'get_test_job',
  'get_deploy_job',
  'get_import_job',
  'wait_for_subagent',
  'wait_for_process',
  'read_process_output',
]);

/** The tool the plan goes through: its text counts as the model's own, and only a new plan is a change. */
const PLAN_TOOL = 'submit_plan';

export interface ChurnCall {
  readonly name: string;
  readonly input: unknown;
  /** It changed something (a file, a command that ran, the plan). */
  readonly progress: boolean;
  readonly readOnly: boolean;
}

/** The file a read reads, or null: a read-only tool named for reading, with a path. */
export function readPath(call: ChurnCall): string | null {
  if (!call.readOnly || !/read/i.test(call.name) || call.name === 'read_process_output') return null;
  const input = call.input;
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Readonly<Record<string, unknown>>;
  const path = record['path'] ?? record['file_path'] ?? record['file'];
  return typeof path === 'string' && path !== '' ? path : null;
}

/** The text's blocks worth counting: its lines without list marks and emphasis, spaces folded, long enough. */
export function textBlocks(text: string): readonly string[] {
  const blocks = new Set<string>();
  for (const line of text.split('\n')) {
    const block = line
      .replace(/^\s*(?:[-*+•>]|\d+[.)]|#+)\s+/u, '')
      .replace(/[*_`]/gu, '')
      .replace(/\s+/gu, ' ')
      .trim()
      .toLowerCase();
    if (block.length >= MIN_BLOCK_CHARS) blocks.add(block);
  }
  return [...blocks];
}

/** Every string in a value, joined by lines (a plan's title, context, steps and notes). */
function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, out);
  else if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) stringsOf(item, out);
  return out;
}

export interface ChurnWatch {
  /** Takes one round (the model's words and the calls it made); answers what churns, or null. */
  afterRound(text: string, calls: readonly ChurnCall[]): string | null;
}

export function churnWatch(limits: ChurnLimits, similarity: number): ChurnWatch {
  const calls = new Map<string, { readonly name: string; times: number }>();
  const files = new Map<string, number>();
  const blocks = new Map<string, number>();
  let lastPlan: string | null = null;
  const clear = (): void => {
    calls.clear();
    files.clear();
    blocks.clear();
  };
  const bump = <K>(map: Map<K, number>, key: K): number => {
    const times = (map.get(key) ?? 0) + 1;
    map.set(key, times);
    return times;
  };
  const write = (text: string): number => {
    let most = 0;
    for (const block of textBlocks(text)) most = Math.max(most, bump(blocks, block));
    return most;
  };

  return {
    afterRound(text, round) {
      const found: string[] = [];
      const textTimes = write(text);
      if (textTimes >= limits.sameText) found.push(`wrote the same text ${String(textTimes)} times`);
      for (const call of round) {
        const key = stableKey(call.input);
        if (call.name === PLAN_TOOL) {
          const same = lastPlan !== null && nearlySame(lastPlan, key, similarity);
          lastPlan = key;
          if (!same && call.progress) {
            clear();
            write(stringsOf(call.input).join('\n'));
            continue;
          }
          const times = write(stringsOf(call.input).join('\n'));
          if (times >= limits.sameText) found.push(`submitted the same plan text ${String(times)} times`);
          continue;
        }
        if (call.progress) {
          clear();
          continue;
        }
        const path = readPath(call);
        if (path !== null) {
          const times = bump(files, path);
          if (times >= limits.sameFile) found.push(`read ${path} ${String(times)} times`);
        }
        if (WAITS.has(call.name)) continue;
        const entry = calls.get(`${call.name}\u0000${key}`) ?? { name: call.name, times: 0 };
        entry.times += 1;
        calls.set(`${call.name}\u0000${key}`, entry);
        if (entry.times >= limits.sameCall)
          found.push(`called ${call.name} ${String(entry.times)} times with the same input`);
      }
      return found.length === 0 ? null : `${[...new Set(found)].join(', ')}, with nothing changed in between`;
    },
  };
}
