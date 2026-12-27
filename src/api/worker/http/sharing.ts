/** Shared conversations over HTTP (src/api/contract/sharing.ts). */
import * as z from 'zod';
import type { ShareAccess, ShareVisibility, sharingApi } from '../../contract/index.ts';
import { count, timestamp } from '../schemas.ts';
import { conversationSchema, messageSchema } from './chat.ts';
import type { HttpRoutesFor } from './types.ts';

const ACCESS = ['view', 'continue'] as const satisfies readonly ShareAccess[];
const VISIBILITY = ['org', 'anyone'] as const satisfies readonly ShareVisibility[];

export const shareLinkSchema = z
  .object({
    conversationId: z.string().min(1),
    token: z.string().min(1),
    access: z.enum(ACCESS),
    visibility: z.enum(VISIBILITY),
    createdAt: timestamp,
    snapshotAt: timestamp,
    viewCount: count,
  })
  .readonly();

export const conversationShareSchema = z.object({ link: shareLinkSchema.nullable() }).readonly();

export const shareConversationRequestSchema = z
  .object({ access: z.enum(ACCESS), visibility: z.enum(VISIBILITY) })
  .readonly();

export const sharedConversationSchema = z
  .object({
    token: z.string().min(1),
    title: z.string(),
    sharedByName: z.string(),
    snapshotAt: timestamp,
    access: z.enum(ACCESS),
    messages: z.array(messageSchema).readonly(),
  })
  .readonly();

export const sharingHttp = {
  getConversationShare: conversationShareSchema,
  shareConversation: conversationShareSchema,
  unshareConversation: conversationShareSchema,
  getSharedConversation: sharedConversationSchema,
  continueSharedConversation: conversationSchema,
} satisfies HttpRoutesFor<typeof sharingApi>;
