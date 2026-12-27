/** The room panel's words for the codes the server sends (post kinds, resource kinds, claim states), from its catalog. */
import type { RoomPost, RoomResource } from '../../../../api/contract/index.ts';
import { formatDate } from '../../../../app/shell/index.ts';
import { t, type CopyText } from '../../../../copy/index.ts';

export const kindText = (kind: RoomPost['kind']): CopyText => t(`room.kind.${kind}`);

export const authorText = (post: RoomPost): CopyText =>
  post.author.kind === 'system'
    ? t('room.author.system')
    : t(`room.author.${post.author.kind}`, { name: post.author.name });

export const resourceText = (resource: RoomResource): CopyText =>
  t('room.post.resource', { kind: t(`room.resourceKind.${resource.kind}`), name: resource.name });

export const untilText = (post: RoomPost): CopyText | null =>
  post.expiresAt === null ? null : t('room.post.until', { time: formatDate(post.expiresAt) });
