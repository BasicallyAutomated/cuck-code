/** Schemas of the realtime WebSocket's server frames (protocol in src/api/contract/realtime.ts). */
import * as z from 'zod';
import type {
  Presence,
  RealtimeClientFrame,
  RealtimeEventType,
  RealtimeServerFrame,
  TypingAction,
  ViewingAction,
} from '../../contract/index.ts';
import { apiErrorBodySchema, count, cursor, id } from '../schemas.ts';
import { conversationSummarySchema, messageSchema, personSchema, reactionSummarySchema } from './chat.ts';
import {
  codeDiagnosticSchema,
  codeLspResultSchema,
  codeSessionSchema,
  subagentListSchema,
  testCaseSchema,
} from './code.ts';
import { notificationSchema } from './notifications.ts';
import { callEventSchemas } from './calls.ts';
import { voiceEventSchemas } from './voice.ts';

const PRESENCE = ['online', 'away', 'busy', 'offline'] as const satisfies readonly Presence[];
const OUTPUT_STREAMS = ['stdout', 'stderr', 'pty'] as const;

const EVENT = {
  messageCreated: 'message.created',
  messageUpdated: 'message.updated',
  messageDeleted: 'message.deleted',
  typing: 'typing',
  presence: 'presence',
  read: 'read',
  delivered: 'delivered',
  reaction: 'reaction',
  conversationUpdated: 'conversation.updated',
  conversationCreated: 'conversation.created',
  conversationShared: 'conversation.shared',
  notificationCreated: 'notification.created',
  codeOutput: 'code.output',
  codeExit: 'code.exit',
  terminalOutput: 'code.terminal.output',
  terminalReset: 'code.terminal.reset',
  terminalExit: 'code.terminal.exit',
  terminalGone: 'code.terminal.gone',
  codeTest: 'code.test',
  codeDiagnostics: 'code.diagnostics',
  codeLsp: 'code.lsp.response',
  codeFiles: 'code.files.changed',
  codeSession: 'code.session.updated',
  codeCrew: 'code.crew',
  codeImport: 'code.import.updated',
  resourceChanged: 'resource.changed',
  viewers: 'viewers',
} as const satisfies Readonly<Record<string, RealtimeEventType>>;

const FRAME = {
  ready: 'ready',
  event: 'event',
  resync: 'resync',
  pong: 'pong',
} as const satisfies Readonly<Record<string, RealtimeServerFrame['kind']>>;

const DISCRIMINATOR = { event: 'type', frame: 'kind' } as const;

export const realtimeEventSchema = z.discriminatedUnion(DISCRIMINATOR.event, [
  z.object({ type: z.literal(EVENT.messageCreated), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.messageUpdated), message: messageSchema }).readonly(),
  z.object({ type: z.literal(EVENT.messageDeleted), conversationId: id, messageId: id }).readonly(),
  z.object({ type: z.literal(EVENT.typing), conversationId: id, personId: id, typing: z.boolean() }).readonly(),
  z.object({ type: z.literal(EVENT.presence), personId: id, presence: z.enum(PRESENCE) }).readonly(),
  z.object({ type: z.literal(EVENT.read), conversationId: id, personId: id, messageId: id }).readonly(),
  z.object({ type: z.literal(EVENT.delivered), conversationId: id, personId: id, messageId: id }).readonly(),
  z
    .object({
      type: z.literal(EVENT.reaction),
      conversationId: id,
      messageId: id,
      reactions: z.array(reactionSummarySchema).readonly(),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.conversationUpdated), conversation: conversationSummarySchema }).readonly(),
  z
    .object({ type: z.literal(EVENT.conversationCreated), conversation: conversationSummarySchema, createdBy: id })
    .readonly(),
  z
    .object({
      type: z.literal(EVENT.conversationShared),
      conversationId: id,
      title: z.string(),
      sharedBy: id,
      audience: z.enum(['people', 'link']),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.notificationCreated), notification: notificationSchema }).readonly(),
  z
    .object({
      type: z.literal(EVENT.codeOutput),
      streamId: id,
      seq: count,
      stream: z.enum(OUTPUT_STREAMS),
      data: z.string(),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.codeExit), streamId: id, exitCode: z.number().int().nullable() }).readonly(),
  z.object({ type: z.literal(EVENT.terminalOutput), terminalId: id, offset: count, data: z.string() }).readonly(),
  z.object({ type: z.literal(EVENT.terminalReset), terminalId: id, offset: count }).readonly(),
  z
    .object({
      type: z.literal(EVENT.terminalExit),
      terminalId: id,
      offset: count,
      exitCode: z.number().int().nullable(),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.terminalGone), terminalId: id }).readonly(),
  z.object({ type: z.literal(EVENT.codeTest), runId: id, testCase: testCaseSchema }).readonly(),
  z
    .object({
      type: z.literal(EVENT.codeDiagnostics),
      projectId: id,
      path: z.string().min(1),
      diagnostics: z.array(codeDiagnosticSchema).readonly(),
    })
    .readonly(),
  z
    .object({
      type: z.literal(EVENT.codeLsp),
      requestId: id,
      result: codeLspResultSchema.nullable(),
      error: apiErrorBodySchema.nullable(),
    })
    .readonly(),
  z.object({ type: z.literal(EVENT.codeFiles), projectId: id, paths: z.array(z.string()).readonly() }).readonly(),
  z.object({ type: z.literal(EVENT.codeSession), session: codeSessionSchema }).readonly(),
  z.object({ type: z.literal(EVENT.codeCrew), sessionId: id, crew: subagentListSchema }).readonly(),
  z.object({ type: z.literal(EVENT.codeImport), importId: id }).readonly(),
  ...voiceEventSchemas,
  ...callEventSchemas,
  z.object({ type: z.literal(EVENT.resourceChanged), resource: z.string().min(1) }).readonly(),
  z
    .object({ type: z.literal(EVENT.viewers), resource: z.string().min(1), viewers: z.array(personSchema).readonly() })
    .readonly(),
]);

export const realtimeServerFrameSchema = z.discriminatedUnion(DISCRIMINATOR.frame, [
  z.object({ kind: z.literal(FRAME.ready), cursor: cursor.nullable() }).readonly(),
  z.object({ kind: z.literal(FRAME.event), cursor, event: realtimeEventSchema }).readonly(),
  z.object({ kind: z.literal(FRAME.resync), cursor }).readonly(),
  z.object({ kind: z.literal(FRAME.pong) }).readonly(),
]);

// ── what a server checks (the client's frames) ──────────────────────────────────────────────────────

const CLIENT_FRAME = {
  hello: 'hello',
  ping: 'ping',
  action: 'action',
} as const satisfies Readonly<Record<string, RealtimeClientFrame['kind']>>;

export const typingActionSchema = z
  .object({ type: z.literal('typing'), conversationId: id, typing: z.boolean() })
  .readonly() satisfies z.ZodType<TypingAction>;

export const viewingActionSchema = z
  .object({ type: z.literal('viewing'), resource: z.string().min(1).max(200), viewing: z.boolean() })
  .readonly() satisfies z.ZodType<ViewingAction>;

/**
 * A client frame's envelope. The action is checked only for its `type` here: `typing` and `viewing` have their
 * schemas above, every other action is checked by the server module that handles it (voice, calls, code).
 */
export const realtimeClientFrameSchema = z.discriminatedUnion(DISCRIMINATOR.frame, [
  z.object({ kind: z.literal(CLIENT_FRAME.hello), token: z.string().nullable(), cursor: cursor.nullable() }).readonly(),
  z.object({ kind: z.literal(CLIENT_FRAME.ping) }).readonly(),
  z.object({ kind: z.literal(CLIENT_FRAME.action), action: z.looseObject({ type: z.string().min(1) }) }).readonly(),
]);

/** A server frame, or null when it is not valid JSON or not a valid frame (dropped). */
export function parseServerFrame(data: unknown): RealtimeServerFrame | null {
  if (typeof data !== 'string') return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const result = realtimeServerFrameSchema.safeParse(json);
  return result.success ? result.data : null;
}
