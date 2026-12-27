/**
 * Machine notes beside a machine tool call: what a host attaches when a call targets one computer (the host's
 * `list_machines` / `run_on_machine` answers), so the agent reads that machine's profile and its notes BEFORE it guesses
 * how to work there. The fixed block carries only one line per machine; this is the full picture, for the machine in
 * hand. Only what the caller may see: a machine they cannot reach answers nothing.
 */
import type { EngineDeps } from './engine.ts';
import type { MemoryCaller } from './ports.ts';
import { renderNotes, retrieve } from './retrieve.ts';
import type { Anchor } from './types.ts';

/** The notes' share of a tool answer (the profile comes on top, at most MACHINE_PROFILE_MAX_CHARS). */
export const MACHINE_NOTES_BUDGET = 400;

export interface MachineMemory {
  /** The machine's profile (what it is, how it is reached, its quirks), or null when none is written yet. */
  readonly profile: string | null;
  /** Its notes that best match the call, rendered with their ids to cite; empty when none matched. */
  readonly notes: string;
}

export async function machineMemory(
  deps: EngineDeps,
  caller: MemoryCaller,
  machineId: string,
  request: {
    /** What the call is about (its command, the machine's name): the notes are ranked against it. */
    readonly query: string;
    /** The caller's tools: a tool lesson attaches only for these. */
    readonly toolNames?: readonly string[];
    readonly signal?: AbortSignal;
  },
): Promise<MachineMemory | null> {
  const anchor: Anchor = { kind: 'machine', id: machineId };
  // The caller's reach decides (the visibility port: a machine's notes are theirs when they reach it): a machine they
  // cannot reach has no notes for them, not even its profile.
  if (!(await deps.host.visibility.canWrite({ ...caller, impersonating: false }, anchor, null))) return null;
  const profile = deps.profiles === null ? null : await deps.profiles.getProfile(anchor);
  const found = await retrieve(deps, {
    caller,
    message: request.query,
    anchors: [anchor],
    ...(request.toolNames === undefined ? {} : { toolNames: request.toolNames }),
    tokenBudget: MACHINE_NOTES_BUDGET,
    limit: 6,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  });
  const text = profile?.text ?? '';
  return { profile: text === '' ? null : text, notes: renderNotes(found.memories) };
}
