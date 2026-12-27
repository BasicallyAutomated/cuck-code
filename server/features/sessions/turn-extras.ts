/**
 * What a saved turn's messages carry beyond the turn itself (one chat, step 14: the Chat tab's features on the one
 * chat), read once per page for the page's turns: the files attached to the person's words (./turn-attachments.ts)
 * and the other versions it has (./versions.ts), the person's thumbs on each reply (./turn-feedback.ts) and the
 * documents, apps and sources a reply carries (./turn-parts.ts); the person's words never show the document line the
 * agent read after them (./turn-attachments.ts › `withoutOpenDocument`).
 * One decorator for a page (./message-pages.ts › `listMessagePage`) and for one message whole (`messageWhole`).
 */
import type { Message, MessageVersions } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import type { SessionOwner } from './store.ts';
import { turnAttachments, withAttachments, withoutOpenDocument } from './turn-attachments.ts';
import { turnFeedback, withFeedback } from './turn-feedback.ts';
import { turnParts, withTurnParts } from './turn-parts.ts';
import { versionsOf } from './versions.ts';

/** The decorator of `turnIds`' messages (a message of another turn passes as it is). */
export async function turnExtras(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turnIds: readonly string[],
): Promise<(message: Message) => Message> {
  const files = await turnAttachments(services, turnIds);
  const versions = await versionsOf(services, owner, sessionId, turnIds);
  const ratings = await turnFeedback(services, owner, sessionId, turnIds);
  const parts = await turnParts(services, owner, sessionId, turnIds);
  return (message) =>
    withTurnParts(
      withFeedback(withVersions(withoutOpenDocument(withAttachments(message, files)), versions), ratings),
      parts,
    );
}

/** The person's words with their versions, when they have any (`<turn>:in`). */
function withVersions(message: Message, versions: ReadonlyMap<string, MessageVersions>): Message {
  if (message.role !== 'user' || !message.id.endsWith(':in')) return message;
  const found = versions.get(message.id.slice(0, -':in'.length));
  return found === undefined ? message : { ...message, versions: found };
}
