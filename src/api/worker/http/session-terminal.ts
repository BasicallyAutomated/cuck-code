/**
 * Terminal mode over HTTP (contract: src/api/contract/session-terminal.ts): the answers HttpBackend validates and the
 * request body the server checks.
 */
import * as z from 'zod';
import { CODE_SESSION_TERMINAL_HARNESSES, type sessionTerminalApi } from '../../contract/index.ts';
import { id } from '../schemas.ts';
import { codeTerminalSchema } from './code.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeSessionTerminalSchema = z
  .object({
    sessionId: id,
    harness: z.enum(CODE_SESSION_TERMINAL_HARNESSES),
    available: z.boolean(),
    terminal: codeTerminalSchema.nullable(),
  })
  .readonly();

/** A terminal's size (the code module's terminals take the same bounds). */
export const openCodeSessionTerminalRequestSchema = z
  .object({ cols: z.number().int().min(1).max(1000), rows: z.number().int().min(1).max(1000) })
  .readonly();

export const sessionTerminalHttp = {
  getCodeSessionTerminal: codeSessionTerminalSchema,
  openCodeSessionTerminal: codeSessionTerminalSchema,
  closeCodeSessionTerminal: codeSessionTerminalSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof sessionTerminalApi>;
