/**
 * What a hub's request must look like before the app acts on it (hub API 2.1, ../../../../packages/sdk/src/hub/
 * app-link/remote.ts). The hub is the person's own, but its requests are still input: a malformed one is refused
 * `invalid`, never half-run.
 */
import * as z from 'zod';
import {
  APP_LINK_API_METHODS,
  APP_LINK_EFFORTS,
  APP_LINK_PERMISSION_MODES,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';

const id = z.string().min(1).max(200);
const json: z.ZodType = z.unknown();
const mode = z.enum(APP_LINK_PERMISSION_MODES).optional();
const filePath = z.string().min(1).max(1000);
/**
 * 2.2 (`turnOptions`): what a turn started from the hub asks for, the shape `SendCodeMessageRequest` takes from the
 * app's own composer (the Code API validates the model id itself; `auto` is main-turn Auto).
 */
const turnOptions = {
  modelId: id.optional(),
  effort: z.enum(APP_LINK_EFFORTS).optional(),
  context: z
    .object({
      openFiles: z.array(filePath).max(200).optional(),
      selection: z
        .object({ path: filePath, startLine: z.number().int().positive(), endLine: z.number().int().positive() })
        .optional(),
    })
    .optional(),
};
const size = z.number().int().min(1).max(1000);

export const remoteRequestSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('ping') }),
  z.object({ op: z.literal('projects.list') }),
  z.object({ op: z.literal('projects.get'), projectId: id }),
  z.object({
    op: z.literal('memory.recall'),
    query: z.string().max(4000),
    projectId: id.optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }),
  z.object({
    op: z.literal('api.call'),
    method: z.enum(APP_LINK_API_METHODS),
    path: z.string().min(4).max(2000),
    query: z.record(z.string().max(200), z.string().max(4000)).optional(),
    body: json.optional(),
  }),
  z.object({
    op: z.literal('events.subscribe'),
    subscriptionId: id,
    topic: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('session'), sessionId: id }),
      z.object({ kind: z.literal('realtime'), projectId: id }),
    ]),
    after: z.string().max(400).nullable().optional(),
    afterSeq: z.number().int().min(0).optional(),
    fromTurn: id.optional(),
  }),
  z.object({ op: z.literal('events.unsubscribe'), subscriptionId: id }),
  z.object({ op: z.literal('machines.list') }),
  z.object({ op: z.literal('testRuns.get'), projectId: id, runId: id }),
  z.object({
    op: z.literal('sessions.start'),
    projectId: id,
    title: z.string().max(200).optional(),
    permissionMode: mode,
    prompt: z.string().max(100_000).optional(),
    ...turnOptions,
  }),
  z.object({
    op: z.literal('sessions.steer'),
    sessionId: id,
    content: z.string().min(1).max(100_000),
    messageId: z.uuid().optional(),
    ...turnOptions,
  }),
  z.object({ op: z.literal('sessions.stop'), sessionId: id, messageId: id.optional() }),
  z.object({
    op: z.literal('tasks.handoff'),
    projectId: id,
    task: z.object({
      hubTaskId: id,
      title: z.string().min(1).max(300),
      description: z.string().max(50_000).optional(),
      url: z.url().max(2000).optional(),
      // P.6/P.7 (../work.ts): the hub's work id, the acceptance notes the verifier checks, the attempts it may take.
      workId: z
        .string()
        .regex(/^[A-Za-z0-9._:-]{1,200}$/)
        .optional(),
      acceptance: z.string().max(50_000).optional(),
      maxAttempts: z.number().int().min(1).max(10).optional(),
    }),
    permissionMode: mode,
  }),
  z.object({ op: z.literal('projects.linkJob'), projectId: id, launchSiteJobId: id, businessId: id }),
  z.object({ op: z.literal('projects.unlinkJob'), projectId: id, launchSiteJobId: id.optional() }),
  // 2.2 (`terminalInput`): a terminal the hub opened through the link.
  z.object({ op: z.literal('terminals.input'), projectId: id, terminalId: id, data: z.string().min(1).max(64_000) }),
  z.object({ op: z.literal('terminals.resize'), projectId: id, terminalId: id, cols: size, rows: size }),
]);

export type RemoteRequestInput = z.infer<typeof remoteRequestSchema>;
