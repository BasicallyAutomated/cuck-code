/**
 * The tool catalogue: every folder's tools, plus `find_tools` over them (§ One agent runtime › Finding tools).
 *
 * The folders are listed in ./folders.ts (its `@gen:tools` anchor), one line each. A lane adds its folder's line there
 * and nowhere else (files/, shell/, web/ … the tools lane; git/, lanes/, tests/, agents/ the git lane; machines/ the
 * worker lane; fleet/ the resources lane; planning/ the planning lane). Two lanes adding a line at once is a trivial
 * merge the integrator resolves.
 */
import type { JsonSchema } from '../ports.ts';
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import * as folders from './folders.ts';
import { defineTool, type AnyAgentTool, type ToolSet, type ToolSetContext } from './types.ts';
import { SCHEMA_VENDOR } from '../types.ts';

/** The registered folders, in name order. */
export const TOOL_SETS: readonly ToolSet[] = Object.values(folders);

export interface ToolCatalogue {
  readonly tools: readonly AnyAgentTool[];
  get(name: string): AnyAgentTool | undefined;
  /** The tools whose folder is in `folders` (a profile's defaults), plus `find_tools`. */
  forFolders(folders: readonly string[]): readonly AnyAgentTool[];
}

export const FIND_TOOLS = 'find_tools';

interface FindToolsInput {
  readonly query: string;
  readonly limit?: number;
}

/** A hand-written Standard Schema: the runtime depends on no validation library. */
const findToolsInput: StandardSchemaV1<FindToolsInput> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<FindToolsInput> {
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => key !== 'query' && key !== 'limit');
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const query = record['query'];
      const limit = record['limit'];
      if (typeof query !== 'string' || query.trim() === '' || query.length > 500)
        return { issues: [{ message: 'query: 1 to 500 characters', path: ['query'] }] };
      if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50))
        return { issues: [{ message: 'limit: an integer from 1 to 50', path: ['limit'] }] };
      return { value: limit === undefined ? { query } : { query, limit } };
    },
  },
};

const FIND_TOOLS_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 500, description: 'What you want to do, in a few words.' },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'At most this many tools (default 10).' },
  },
  required: ['query'],
  additionalProperties: false,
};

export interface FoundTool {
  readonly name: string;
  readonly description: string;
  readonly folder: string;
  readonly tier: AnyAgentTool['tier'];
  readonly readOnly: boolean;
  /** Offered in this session already, or only in the catalogue (it can be added within the mode and allowlist). */
  readonly offered: boolean;
}

/** Scores a tool for a query: every query word found in its name or description counts, a name hit twice. */
function score(tool: AnyAgentTool, words: readonly string[]): number {
  const name = tool.name.toLowerCase();
  const description = tool.description.toLowerCase();
  let total = 0;
  for (const word of words) {
    if (name.includes(word)) total += 2;
    else if (description.includes(word)) total += 1;
  }
  return total;
}

function findTools(all: readonly AnyAgentTool[], offered: ReadonlySet<string>): AnyAgentTool {
  return {
    ...defineTool<StandardSchemaV1<FindToolsInput>, readonly FoundTool[]>({
      name: FIND_TOOLS,
      description:
        'Searches every tool this agent can get, by what you want to do, and says which are offered now and which ' +
        'could be added. It does not run or install anything. Today it covers the built-in catalogue (tier 1); ' +
        'installed software, MCP servers and agent-written tools join as their tiers land.',
      input: findToolsInput,
      inputJsonSchema: FIND_TOOLS_SCHEMA,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) => input.query,
      execute(_context, input) {
        const words = input.query
          .toLowerCase()
          .split(/\s+/)
          .filter((word) => word.length > 0);
        const found = all
          .filter((tool) => tool.name !== FIND_TOOLS)
          .map((tool) => ({ tool, points: score(tool, words) }))
          .filter((entry) => entry.points > 0)
          .sort((a, b) => b.points - a.points || a.tool.name.localeCompare(b.tool.name))
          .slice(0, input.limit ?? 10)
          .map(({ tool }): FoundTool => ({
            name: tool.name,
            description: tool.description,
            folder: tool.folder,
            tier: tool.tier,
            readOnly: tool.readOnly,
            offered: offered.has(tool.name),
          }));
        return Promise.resolve({ ok: true, value: found });
      },
    }),
    folder: 'catalogue',
  };
}

/** Builds the catalogue from the registered folders (and any extra sets a host or a test adds). */
export function createCatalogue(context: ToolSetContext, extra: readonly ToolSet[] = []): ToolCatalogue {
  const tools: AnyAgentTool[] = [];
  const names = new Set<string>();
  for (const set of [...TOOL_SETS, ...extra]) {
    for (const tool of set.create(context)) {
      if (names.has(tool.name) || tool.name === FIND_TOOLS)
        throw new Error(`two tools are named ${tool.name} (${set.folder})`);
      names.add(tool.name);
      tools.push(tool);
    }
  }
  const all = [...tools, findTools(tools, names)];
  return {
    tools: all,
    get: (name) => all.find((tool) => tool.name === name),
    forFolders(wanted) {
      const picked = tools.filter((tool) => wanted.includes(tool.folder));
      return [...picked, findTools(tools, new Set(picked.map((tool) => tool.name)))];
    },
  };
}
