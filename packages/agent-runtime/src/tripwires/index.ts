/**
 * Tripwire memories (A2.27, § Harness ideas 1): a memory attached to a path, a command pattern or a tool that
 * surfaces the moment work touches it ("this is the single sink for X"). The record type is `Tripwire` in ../types.ts
 * (a runtime record in the session/project store; `@cuckcode/memory` keeps its four kinds). This file is the matcher:
 * at each STEP BOUNDARY the runtime hands it the calls the step made, and it returns the tripwires that fire.
 *
 * Rules, each pinned by tests/unit/agent-runtime/tripwires.test.ts:
 *  - every field a trigger sets must match (AND), and a trigger with no field never fires;
 *  - `pathGlob` matches any path the step's calls name, root-relative and normalized (`..` escapes never match);
 *  - `pattern` is a regular expression over a call's target; an invalid or oversized one never fires and is
 *    reported by `validateTripwire`, it never throws mid-turn;
 *  - one tripwire fires once per session unless the person re-arms it (`fired` is the session's set).
 */
import { matchesGlob, normalizeRelative } from '../planning/paths.ts';
import type { Tripwire } from '../types.ts';

export const MAX_PATTERN_LENGTH = 200;
const MAX_TARGET_LENGTH = 2000;

/** What a step did, as the matcher needs it. */
export interface BoundaryCall {
  readonly tool: string;
  /** Root-relative paths the call names (a file it read or changed). */
  readonly paths: readonly string[];
  /** The command line, URL or one-line target. */
  readonly target: string;
}

function compile(pattern: string): RegExp | null {
  if (pattern.length === 0 || pattern.length > MAX_PATTERN_LENGTH) return null;
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

/** Why a tripwire cannot work, or null when it can (what the accept dialog shows). */
export function validateTripwire(tripwire: Tripwire): string | null {
  const { pathGlob, pattern, toolName } = tripwire.trigger;
  if (pathGlob === undefined && pattern === undefined && toolName === undefined) {
    return 'a tripwire needs a path, a pattern or a tool to watch';
  }
  if (pathGlob !== undefined && (pathGlob.trim() === '' || normalizeRelative(pathGlob.replace(/\*/g, 'x')) === null)) {
    return 'the path glob must be a root-relative path';
  }
  if (pattern !== undefined && compile(pattern) === null) return 'the pattern is not a usable regular expression';
  return null;
}

export function tripwireFires(tripwire: Tripwire, calls: readonly BoundaryCall[]): boolean {
  if (validateTripwire(tripwire) !== null) return false;
  const { pathGlob, pattern, toolName } = tripwire.trigger;
  const regex = pattern === undefined ? null : compile(pattern);
  return calls.some(
    (call) =>
      (toolName === undefined || call.tool === toolName) &&
      (pathGlob === undefined || call.paths.some((path) => matchesGlob(pathGlob, path))) &&
      (regex === null || regex.test(call.target.slice(0, MAX_TARGET_LENGTH))),
  );
}

export interface BoundaryResult {
  readonly fire: readonly Tripwire[];
  /** The session's fired set after this boundary. */
  readonly fired: ReadonlySet<string>;
}

/** The step boundary: which of the project's tripwires fire for `calls`, given those already fired this session. */
export function atStepBoundary(
  tripwires: readonly Tripwire[],
  calls: readonly BoundaryCall[],
  fired: ReadonlySet<string>,
): BoundaryResult {
  if (calls.length === 0) return { fire: [], fired };
  const fire = tripwires.filter((tripwire) => !fired.has(tripwire.id) && tripwireFires(tripwire, calls));
  return { fire, fired: new Set([...fired, ...fire.map((tripwire) => tripwire.id)]) };
}

/** The line the model sees when one fires: where it came from, and the memory itself, marked as project memory. */
export function tripwireNotice(tripwire: Tripwire, memoryText: string): string {
  return `[project memory ${tripwire.memoryId}, surfaced because you touched what it guards]\n${memoryText.trim()}`;
}
