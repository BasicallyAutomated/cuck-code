/**
 * The two moves' request frames (`builds.publish`, `imports.fromHub`), answered. ../ops/index.ts calls `answerMoveOp`
 * with every request frame before its own table; an op that is not one of these answers null and falls through.
 */
import * as z from 'zod';
import {
  isAppLinkMoveOp,
  type AppLinkJson,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { RemoteRefusal } from '../remote.ts';
import { BuildRefusal } from './build.ts';
import { startHubImport } from './import-start.ts';
import { startPublish } from './publish.ts';

const id = z.string().min(1).max(200);

const publishSchema = z.object({
  op: z.literal('builds.publish'),
  publishId: z.string().min(1).max(64),
  projectId: id,
  title: z.string().min(1).max(200),
  maxBytes: z.number().int().min(1),
  pieceBytes: z.number().int().min(1),
});

const importSchema = z.object({
  op: z.literal('imports.fromHub'),
  importId: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  files: z.number().int().min(0),
  bytes: z.number().int().min(0),
});

/**
 * The reply for a request frame that is one of the two moves; null for any other op. The move is the hub's of the link
 * `linkId` (the link the frame came on: accounts phase 4b).
 */
export async function answerMoveOp(
  services: AppServices,
  frame: { readonly requestId: string; readonly request: unknown },
  linkId: string,
): Promise<AppLinkUpItem | null> {
  const op = (frame.request as { op?: unknown } | null)?.op;
  if (typeof op !== 'string' || !isAppLinkMoveOp(op)) return null;
  const { requestId } = frame;
  const refused = (code: string, message: string): AppLinkUpItem => ({
    type: 'reply',
    requestId,
    ok: false,
    error: { code, message },
  });
  const parsed = (op === 'builds.publish' ? publishSchema : importSchema).safeParse(frame.request);
  if (!parsed.success) return refused('invalid', parsed.error.issues[0]?.message ?? 'the request is malformed');
  try {
    const result =
      parsed.data.op === 'builds.publish'
        ? await startPublish(services, { ...parsed.data, linkId })
        : await startHubImport(services, { ...parsed.data, linkId });
    return { type: 'reply', requestId, ok: true, result: result as unknown as AppLinkJson };
  } catch (error) {
    if (error instanceof RemoteRefusal) return { type: 'reply', requestId, ok: false, error: error.body };
    if (error instanceof BuildRefusal) return refused(error.code, error.message);
    services.log.warn({ err: error, op }, 'app-link: a hub move failed to start');
    return refused('failed', error instanceof Error ? error.message : 'the request failed');
  }
}
