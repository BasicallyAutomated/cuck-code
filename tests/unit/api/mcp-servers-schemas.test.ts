/** MCP servers (A5.3): each HTTP schema infers exactly its contract interface. */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  McpAllowlist,
  McpRegistry,
  McpServerEntry,
  McpServerGone,
  McpServerPatch,
  ProjectMcpServers,
  SaveMcpServerRequest,
  SetProjectMcpServerRequest,
  UpdateMcpAllowlistRequest,
} from '../../../src/api/contract/index.ts';
import type {
  mcpAllowlistSchema,
  mcpRegistrySchema,
  mcpServerEntrySchema,
  mcpServerGoneSchema,
  mcpServerPatchSchema,
  projectMcpServersSchema,
  saveMcpServerRequestSchema,
  setProjectMcpServerRequestSchema,
  updateMcpAllowlistRequestSchema,
} from '../../../src/api/worker/http/mcp-servers.ts';

describe('MCP servers schemas', () => {
  it('infer the contract types', () => {
    expectTypeOf<z.infer<typeof mcpServerEntrySchema>>().toEqualTypeOf<McpServerEntry>();
    expectTypeOf<z.infer<typeof mcpAllowlistSchema>>().toEqualTypeOf<McpAllowlist>();
    expectTypeOf<z.infer<typeof mcpRegistrySchema>>().toEqualTypeOf<McpRegistry>();
    expectTypeOf<z.infer<typeof saveMcpServerRequestSchema>>().toEqualTypeOf<SaveMcpServerRequest>();
    expectTypeOf<z.infer<typeof mcpServerPatchSchema>>().toEqualTypeOf<McpServerPatch>();
    expectTypeOf<z.infer<typeof updateMcpAllowlistRequestSchema>>().toEqualTypeOf<UpdateMcpAllowlistRequest>();
    expectTypeOf<z.infer<typeof mcpServerGoneSchema>>().toEqualTypeOf<McpServerGone>();
    expectTypeOf<z.infer<typeof projectMcpServersSchema>>().toEqualTypeOf<ProjectMcpServers>();
    expectTypeOf<z.infer<typeof setProjectMcpServerRequestSchema>>().toEqualTypeOf<SetProjectMcpServerRequest>();
  });
});
