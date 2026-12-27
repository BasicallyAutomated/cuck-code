/** mcp-servers: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  McpEnvMapping,
  McpHeaderTemplate,
  McpOAuthCallbackQuery,
  McpOAuthConnection,
  McpOAuthStart,
  McpServerCredentials,
  SetMcpServerSecretRequest,
  StartMcpOAuthRequest,
  UpdateMcpServerCredentialsRequest,
} from '../../../../src/api/contract/index.ts';
import {
  mcpEnvMappingSchema,
  mcpHeaderTemplateSchema,
  mcpOAuthCallbackQuerySchema,
  mcpOAuthConnectionSchema,
  mcpOAuthStartSchema,
  mcpServerCredentialsSchema,
  setMcpServerSecretRequestSchema,
  startMcpOAuthRequestSchema,
  updateMcpServerCredentialsRequestSchema,
} from '../../../../src/api/worker/http/mcp-servers.ts';

describe('mcp-servers schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof mcpEnvMappingSchema>>().toEqualTypeOf<McpEnvMapping>();
    expectTypeOf<z.infer<typeof mcpHeaderTemplateSchema>>().toEqualTypeOf<McpHeaderTemplate>();
    expectTypeOf<z.infer<typeof mcpServerCredentialsSchema>>().toEqualTypeOf<McpServerCredentials>();
    expectTypeOf<
      z.infer<typeof updateMcpServerCredentialsRequestSchema>
    >().toEqualTypeOf<UpdateMcpServerCredentialsRequest>();
    expectTypeOf<z.infer<typeof setMcpServerSecretRequestSchema>>().toEqualTypeOf<SetMcpServerSecretRequest>();
    expectTypeOf<z.infer<typeof startMcpOAuthRequestSchema>>().toEqualTypeOf<StartMcpOAuthRequest>();
    expectTypeOf<z.infer<typeof mcpOAuthStartSchema>>().toEqualTypeOf<McpOAuthStart>();
    expectTypeOf<z.infer<typeof mcpOAuthConnectionSchema>>().toEqualTypeOf<McpOAuthConnection>();
    expectTypeOf<z.infer<typeof mcpOAuthCallbackQuerySchema>>().toEqualTypeOf<McpOAuthCallbackQuery>();
    // @gen:schema-types
  });
});
