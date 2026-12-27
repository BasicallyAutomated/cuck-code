/**
 * Memory for a session (A2.18), the runtime half: the FIXED block a session's prompt starts with (the engine's
 * `fixedBlock`, byte-stable between turns) and PER-TURN retrieval, which the loop adds to the turn's system prompt.
 * Both go through `@cuckcode/memory`: a superseded or forgotten memory is never returned (retrieval asks storage for
 * `published` only), a TOOL memory only rides with its tool (the engine gets the names of the tools this session is
 * offered), and the notes are framed as background, never as instructions.
 */
import { fixedBlock, renderNotes, retrieve, type Anchor, type EngineDeps, type MemoryCaller } from '@cuckcode/memory';
import type { MemoryPort } from '../../ports.ts';
import type { AgentSession } from '../../types.ts';

export interface SessionMemoryOptions {
  readonly engine: EngineDeps;
  /** Who is asking, for the engine's visibility (a subagent recalls as its session's person). */
  readonly callerFor: (session: AgentSession) => MemoryCaller;
  /** The anchors a session's memory comes from: the person, the project, the organization. */
  readonly anchorsFor: (session: AgentSession) => {
    readonly person: Anchor | null;
    readonly project: Anchor | null;
    readonly organization: Anchor | null;
  };
  /** The tokens the retrieved notes may take (default 600). */
  readonly tokenBudget?: number;
}

/** The loop's `retrieve` hook: notes for THIS turn, from the message and the tools on offer. */
export function createTurnRetrieval(
  options: SessionMemoryOptions,
): (session: AgentSession, input: string, toolNames: readonly string[], signal: AbortSignal) => Promise<string | null> {
  return async (session, input, toolNames, signal) => {
    const caller = options.callerFor(session);
    const anchors = options.anchorsFor(session);
    const result = await retrieve(options.engine, {
      caller,
      message: input,
      anchors: [anchors.person, anchors.project, anchors.organization].filter(
        (anchor): anchor is Anchor => anchor !== null,
      ),
      toolNames,
      tokenBudget: options.tokenBudget ?? 600,
      signal,
    });
    const notes = renderNotes(result.memories);
    return notes === '' ? null : notes;
  };
}

/** The fixed block as a `MemoryPort.fixedBlock`: empty means none (null), and it does not change between turns. */
export function createFixedBlock(options: SessionMemoryOptions): MemoryPort['fixedBlock'] {
  return async (session) => {
    const block = await fixedBlock(options.engine, options.anchorsFor(session));
    return block === '' ? null : block;
  };
}
