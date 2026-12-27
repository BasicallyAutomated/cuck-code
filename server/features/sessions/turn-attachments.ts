/**
 * The files a person attached to their words in a session (one chat, step 14a: the Chat tab's attachments are the one
 * chat's). Each is an upload referenced by the turn (`attachment_refs`, owner `turn`, the turn's id): a message sent
 * with `attachmentIds` (./send-attachments.ts), or a Chat-tab message brought over. The transcript shows them as
 * `attachment` parts of the person's words; without the uploads module there are none.
 */
import type { Attachment, Message } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { attachmentsFor, attachmentView, dropAttachmentRefs, uploadsDb } from '../uploads/repo.ts';

/** The owner kind of a turn's references. */
export const TURN_OWNER = 'turn';
/**
 * What this app's agent reads after the person's words when they attached files (../chat/agent.ts › `turnInput`): the
 * transcript shows their words alone, the files as parts.
 */
export const ATTACHED = '\n\nThe person attached:\n';
/**
 * What this app's agent reads last when the person's message named the document in front of them (a chat's canvas:
 * ./send-attachments.ts › `withOpenDocument`): the transcript shows their words alone.
 */
export const OPEN_DOCUMENT = '\n\nThe document open beside the chat';

/** The person's words (`<turn>:in`) without the document line the agent read after them, when it read one. */
export function withoutOpenDocument(message: Message): Message {
  if (message.role !== 'user' || !message.id.endsWith(':in')) return message;
  const cut = message.content.indexOf(OPEN_DOCUMENT);
  return cut < 0 ? message : { ...message, content: message.content.slice(0, cut) };
}

/** Each of `turnIds`' attached files, by turn id (none: absent). */
export async function turnAttachments(
  services: AppServices,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, readonly Attachment[]>> {
  if (turnIds.length === 0 || !moduleRuns(services, 'uploads')) return new Map();
  const refs = await uploadsDb(services.db)
    .selectFrom('attachment_refs')
    .select(['attachment_id', 'owner_id'])
    .where('owner_kind', '=', TURN_OWNER)
    .where('owner_id', 'in', [...turnIds])
    .execute();
  if (refs.length === 0) return new Map();
  const rows = await attachmentsFor(services.db, [...new Set(refs.map((ref) => ref.attachment_id))]);
  const now = services.now();
  const byTurn = new Map<string, Attachment[]>();
  for (const ref of refs) {
    const row = rows.get(ref.attachment_id);
    if (row === undefined) continue;
    const list = byTurn.get(ref.owner_id) ?? [];
    list.push(attachmentView(services.config, row, now));
    byTurn.set(ref.owner_id, list);
  }
  return byTurn;
}

/** The person's words (`<turn>:in`) with the files they attached, when they attached any, without the agent's lines. */
export function withAttachments(message: Message, files: ReadonlyMap<string, readonly Attachment[]>): Message {
  if (message.role !== 'user' || !message.id.endsWith(':in')) return message;
  const attached = files.get(message.id.slice(0, -':in'.length));
  if (attached === undefined || attached.length === 0) return message;
  const cut = message.content.indexOf(ATTACHED);
  return {
    ...message,
    ...(cut < 0 ? {} : { content: message.content.slice(0, cut) }),
    parts: [...(message.parts ?? []), ...attached.map((attachment) => ({ type: 'attachment' as const, attachment }))],
  };
}

/** Lets the turns' files go (a deleted session): the uploads' collector deletes those nothing else uses. */
export async function dropTurnAttachments(services: AppServices, turnIds: readonly string[]): Promise<void> {
  if (!moduleRuns(services, 'uploads')) return;
  await dropAttachmentRefs(services.db, TURN_OWNER, turnIds);
}
