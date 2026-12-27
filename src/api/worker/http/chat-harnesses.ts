/**
 * The chat harnesses over HTTP (contract: src/api/contract/chat-harnesses.ts): the answers HttpBackend validates and
 * the request bodies the server checks. The sign-in terminal's shapes are Claude Code's (./accounts.ts).
 */
import * as z from 'zod';
import {
  AI_ACCOUNT_KINDS,
  CHAT_HARNESS_IDS,
  HARNESS_IMPORT_SOURCE_IDS,
  type chatHarnessesApi,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import {
  claudeSignInProgressSchema,
  openClaudeSignInTerminalRequestSchema,
  sendClaudeSignInCodeRequestSchema,
} from './accounts.ts';
import { codeTerminalSchema } from './code.ts';
import { VENDORS } from './models.ts';
import type { HttpRoutesFor } from './types.ts';

export const chatHarnessIdSchema = z.enum(CHAT_HARNESS_IDS);
export const externalChatHarnessIdSchema = z.enum(['claude-code', 'opencode', 'codex']);
const vendor = z.enum(VENDORS);

export const chatHarnessSignInMethodSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).readonly(),
  z.object({ kind: z.literal('api-key'), vendors: z.array(vendor).readonly() }).readonly(),
  z.object({ kind: z.literal('terminal'), accountKind: z.enum(AI_ACCOUNT_KINDS), vendor }).readonly(),
]);

export const chatHarnessAvailabilitySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('available') }).readonly(),
  z
    .object({
      state: z.literal('unavailable'),
      reason: z.enum(['not-installed', 'no-account', 'not-signed-in', 'not-built', 'off']),
      detail: z.string(),
    })
    .readonly(),
]);

export const chatHarnessModelSchema = z
  .object({ id: z.string().min(1).max(300), name: z.string(), note: z.string().exactOptional() })
  .readonly();

export const chatHarnessSchema = z
  .object({
    id: chatHarnessIdSchema,
    name: z.string(),
    description: z.string(),
    signIn: z.array(chatHarnessSignInMethodSchema).readonly(),
    install: z.object({ installed: z.boolean(), version: z.string().nullable() }).readonly().nullable(),
    accounts: z
      .array(
        z
          .object({
            id,
            label: z.string(),
            vendor,
            signIn: z.enum(['api-key', 'terminal']),
            state: z.enum(['ready', 'signed-in', 'not-signed-in', 'unknown', 'unavailable']),
            detail: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    availability: chatHarnessAvailabilitySchema,
    models: z.array(chatHarnessModelSchema).readonly(),
    carries: z.array(z.enum(['conversation', 'memory', 'files', 'tools', 'resume'])).readonly(),
  })
  .readonly();

export const chatHarnessListSchema = z.object({ harnesses: z.array(chatHarnessSchema).readonly() }).readonly();

export const chatHarnessSignInStateSchema = z
  .object({
    harness: externalChatHarnessIdSchema,
    accountId: id,
    state: z.enum(['signed-in', 'not-signed-in', 'not-installed', 'unknown', 'api-key']),
    version: z.string().nullable(),
    signInCommand: z.string().nullable(),
    configFolder: z.string().nullable(),
  })
  .readonly();

export const harnessImportSourceIdSchema = z.enum(HARNESS_IMPORT_SOURCE_IDS);

export const harnessImportSourceListSchema = z
  .object({
    sources: z
      .array(
        z
          .object({
            id: harnessImportSourceIdSchema,
            name: z.string(),
            storage: z.string().nullable(),
            availability: chatHarnessAvailabilitySchema,
            projects: z
              .array(
                z
                  .object({
                    key: z.string().min(1).max(500),
                    name: z.string(),
                    path: z.string(),
                    chats: count,
                    chatList: z
                      .array(
                        z
                          .object({
                            id: z.string().min(1).max(500),
                            title: z.string(),
                            updatedAt: timestamp.nullable(),
                          })
                          .readonly(),
                      )
                      .readonly()
                      .exactOptional(),
                    folderless: z.boolean().exactOptional(),
                    instructionFiles: z.array(z.string()).readonly(),
                    configFiles: z.array(z.string()).readonly(),
                    updatedAt: timestamp.nullable(),
                    importable: z.boolean(),
                    reason: z.string().nullable(),
                  })
                  .readonly(),
              )
              .readonly(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const codeImportHarnessResultSchema = z
  .object({
    source: harnessImportSourceIdSchema,
    project: z.string(),
    state: z.enum(['waiting', 'done', 'failed']),
    transferId: id.nullable(),
    chats: count,
    messages: count,
    instructionFiles: count,
    configFiles: count,
    error: z.string().nullable(),
  })
  .readonly();

export const importHarnessChatsRequestSchema = z
  .object({
    harness: harnessImportSourceIdSchema,
    project: z.string().min(1).max(500),
    chats: z.array(z.string().min(1).max(500)).min(1).max(200).readonly().exactOptional(),
  })
  .readonly();

export const importHarnessChatsResultSchema = z
  .object({
    chats: z
      .array(
        z
          .object({
            chatId: z.string(),
            sessionId: id.nullable(),
            title: z.string(),
            messages: count,
            reason: z.enum(['already', 'empty']).nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const openChatHarnessSignInTerminalRequestSchema = openClaudeSignInTerminalRequestSchema;
export const sendChatHarnessSignInCodeRequestSchema = sendClaudeSignInCodeRequestSchema;

export const chatHarnessesHttp = {
  listChatHarnesses: chatHarnessListSchema,
  getChatHarnessSignIn: chatHarnessSignInStateSchema,
  openChatHarnessSignInTerminal: codeTerminalSchema,
  getChatHarnessSignInProgress: claudeSignInProgressSchema,
  sendChatHarnessSignInCode: claudeSignInProgressSchema,
  closeChatHarnessSignInTerminal: codeTerminalSchema,
  listHarnessImportSources: harnessImportSourceListSchema,
  importHarnessChats: importHarnessChatsResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof chatHarnessesApi>;
