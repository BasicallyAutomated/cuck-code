/**
 * Files attached to a session's message (`SendCodeMessageRequest.attachmentIds`; one chat, step 14a: the Chat tab's
 * attachments are the one chat's). The reply reads them as a Chat-tab reply does (../chat/agent.ts, one way for both):
 * a turn on Claude Code or a registered harness gets them as files (a picture as an image); this app's agent in a
 * project finds them in its `attachments/` folder, and in a projectless chat gets a text file's words inline and a
 * picture shown (../chat/projectless-pictures.ts). Once the reply's turn exists they are the turn's
 * (./turn-attachments.ts), so the transcript shows them under the person's words.
 */
import type { Attachment, MessagePart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { attachedFiles, turnInput } from '../chat/agent.ts';
import { addAttachmentRef, ATTACHMENT_COLUMNS, attachmentView, uploadsDb } from '../uploads/repo.ts';
import { ownerOf, replyIdsOf, type ChatTurnWiring } from './service.ts';
import { OPEN_DOCUMENT, TURN_OWNER } from './turn-attachments.ts';

export interface MessageFiles {
  readonly attachments: readonly Attachment[];
  /** What the turn reads (`reply`'s `attachments`). */
  readonly wiring: NonNullable<ChatTurnWiring['attachments']>;
}

/**
 * The finished uploads `ids` names (the person's organisation's), ready for the turn of session `sessionId`; a missing
 * one is refused (404) before the reply starts. None asked: null.
 */
export async function messageFiles(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  ids: readonly string[],
  content: string,
): Promise<MessageFiles | null> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return null;
  const orgId = principal.org?.id;
  if (!moduleRuns(services, 'uploads') || orgId === undefined) throw notFound('The attachment');
  const rows = await uploadsDb(services.db)
    .selectFrom('attachments')
    .select(ATTACHMENT_COLUMNS)
    .where('id', 'in', unique)
    .where('org_id', '=', orgId)
    .where('status', '=', 'complete')
    .execute();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const now = services.now();
  const attachments = unique.map((id) => {
    const row = byId.get(id);
    if (row === undefined) throw notFound('The attachment');
    return attachmentView(services.config, row, now);
  });
  // The message as the Chat tab keeps one: its words, then its files.
  const message = {
    content,
    org_id: orgId,
    parts: attachments.map((attachment): MessagePart => ({ type: 'attachment', attachment })),
  };
  return {
    attachments,
    wiring: {
      files: attachedFiles(services, message),
      agentInput: () => turnInput(services, principal, sessionId, message),
    },
  };
}

/**
 * The document in front of the person (`SendCodeMessageRequest.context.documentId`: a chat's canvas, one chat 17d),
 * added to what the turn reads after the words (and their files): which document "it" is, and with `read` the
 * document itself (its title, version and text: ../documents/agent.ts › `openDocumentReader`), so a reply asked to
 * change it has it to change. None named: `files` as it was. A turn on Claude Code or a harness reads the words alone.
 */
export function withOpenDocument(
  files: MessageFiles['wiring'] | undefined,
  content: string,
  documentId: string | undefined,
  read?: (documentId: string) => Promise<string>,
): MessageFiles['wiring'] | undefined {
  if (documentId === undefined) return files;
  const note = `${OPEN_DOCUMENT} (what the person means by "the document" or "it"): ${documentId}`;
  return {
    files: files?.files ?? [],
    agentInput: async () =>
      `${files === undefined ? content : await files.agentInput()}${note}${read === undefined ? '' : await read(documentId)}`,
  };
}

/** After the reply `runKey` started: its files are its turn's (by the turn's id, which only the turn knows). */
export async function keepTurnFiles(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  runKey: string,
  files: MessageFiles,
): Promise<boolean> {
  const orgId = principal.org?.id;
  if (orgId === undefined) return false;
  const turnId = [...(await replyIdsOf(services, ownerOf(principal), sessionId))].find(
    ([, key]) => key === runKey,
  )?.[0];
  if (turnId === undefined) return false;
  for (const attachment of files.attachments)
    await addAttachmentRef(services.db, { attachmentId: attachment.id, orgId, ownerKind: TURN_OWNER, ownerId: turnId });
  return true;
}
