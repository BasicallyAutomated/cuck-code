/**
 * Tool memories (A1b.9): when to use which tool, and what is available. They attach ONLY to tools the caller's
 * already-filtered list contains: storage is asked for those tool names alone, and the engine checks again before
 * returning, so a memory about a tool the person cannot use is never shown, not as a hint and not as a ranking
 * nudge. They also improve `find_tools`: a tool a relevant memory points at ranks higher for the query.
 */
import type { EngineDeps } from './engine.ts';
import { retrieve, type Retrieval } from './retrieve.ts';
import type { MemoryCaller } from './ports.ts';
import { tokenize } from './text.ts';

export async function toolMemoriesFor(
  deps: EngineDeps,
  caller: MemoryCaller,
  toolNames: readonly string[],
  message: string,
  limit = 5,
): Promise<Retrieval> {
  if (toolNames.length === 0) return { memories: [], degraded: null, query: message };
  const found = await retrieve(deps, { caller, message, kinds: ['tool'], toolNames, limit, tokenBudget: 400 });
  // Defence in depth: whatever storage returned, a tool outside the list never gets through.
  return {
    ...found,
    memories: found.memories.filter((m) => m.memory.toolName !== null && toolNames.includes(m.memory.toolName)),
  };
}

export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
}

export interface RankedTool {
  readonly name: string;
  readonly score: number;
  readonly memoryBoost: number;
}

/** `find_tools` ranking: word overlap of the query with each tool, plus the score of the tool memories that name it. */
export async function rankTools(
  deps: EngineDeps,
  caller: MemoryCaller,
  tools: readonly ToolDescriptor[],
  query: string,
): Promise<RankedTool[]> {
  const memories = await toolMemoriesFor(
    deps,
    caller,
    tools.map((t) => t.name),
    query,
    10,
  );
  const boost = new Map<string, number>();
  for (const m of memories.memories) {
    if (m.memory.toolName !== null) boost.set(m.memory.toolName, (boost.get(m.memory.toolName) ?? 0) + m.score);
  }
  const words = new Set(tokenize(query));
  return tools
    .map((tool) => {
      const own = new Set(tokenize(`${tool.name.replace(/_/g, ' ')} ${tool.description}`));
      let overlap = 0;
      for (const w of words) if (own.has(w)) overlap += 1;
      const base = words.size === 0 ? 0 : overlap / words.size;
      const memoryBoost = boost.get(tool.name) ?? 0;
      return { name: tool.name, score: base + memoryBoost, memoryBoost };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
