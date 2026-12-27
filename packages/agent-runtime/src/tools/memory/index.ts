/**
 * The `memory` folder: `@cuckcode/memory`'s four tools (`recall_memory`, `remember`, `correct`, `forget`), wrapped as
 * runtime tools without changing them. `recall_memory` reads; the other three write memories (effect `memory`), so
 * the gate asks for them outside `bypass`. Only when the host gave the runtime a `MemoryPort`.
 */
import type { MemoryTool } from '@cuckcode/memory';
import { defineTool, defineToolSet, type AnyAgentTool, type ToolSetContext } from '../types.ts';

function wrap(tool: MemoryTool, context: ToolSetContext): Omit<AnyAgentTool, 'folder'> {
  return defineTool({
    name: tool.name,
    description: tool.description,
    input: tool.input,
    // The tool's own JSON Schema: its input is hand-written, and a derived one has no fields (2026-11-26).
    inputJsonSchema: tool.inputJsonSchema,
    readOnly: !tool.writes,
    effect: 'memory',
    tier: 1,
    target: () => tool.name,
    async execute(run, input) {
      const memory = context.ports.memory;
      if (memory === null) return { ok: false, reason: 'gap', message: 'this runtime has no memory' };
      const result = await tool.execute(
        { caller: memory.callerFor(run.session), sourceId: run.session.id, signal: run.signal },
        input,
      );
      return result;
    },
  });
}

export const toolset = defineToolSet('memory', (context) =>
  context.ports.memory === null ? [] : context.ports.memory.tools.map((tool) => wrap(tool, context)),
);

export { createFixedBlock, createTurnRetrieval, type SessionMemoryOptions } from './retrieval.ts';
