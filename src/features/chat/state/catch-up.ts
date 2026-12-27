/**
 * Reads a loaded conversation's newest messages and brings its timeline up to date: known ones are updated, new ones
 * (after the newest held) are rendered first, then appended in order. Messenger mode runs it after a resync; voice
 * mode after a session that saved turns (they were written by the server, not sent from here).
 */
import type { CursorPage, Id, Message } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import type { MarkdownClient } from '../../../app/markdown/index.ts';
import type { ConversationTimeline } from './conversation-timeline.ts';
import { renderItemsOf, type TimelineIndex } from './timeline-index.ts';

/** How many of the newest messages a catch-up reads. */
export const CATCH_UP_LIMIT = 50;
/** Rendering waits this long at most before a row shows its plain text (the render lands later). */
const CATCH_UP_PARSE_DEADLINE_MS = 400;

export interface CatchUpDeps {
  readonly api: ApiClient;
  readonly markdown: MarkdownClient;
}

/** Renders messages ahead of their rows (plain text until the render arrives when it is slow or fails). */
export async function renderAhead(
  markdown: MarkdownClient,
  messages: readonly Message[],
  deadlineMs: number,
): Promise<void> {
  const items = messages
    .filter((message) => message.deletedAt === undefined)
    .flatMap((message) => renderItemsOf(message, message.conversationId));
  if (items.length === 0) return;
  try {
    await markdown.renderMessages(items, { deadlineMs });
  } catch {
    // Plain text until the render arrives (RenderStore).
  }
}

/**
 * `pending(index, message)`: a message this client already shows under another key (messenger's outbox echo), so it
 * is not appended twice.
 */
export async function catchUpConversation(
  deps: CatchUpDeps,
  timeline: ConversationTimeline | undefined,
  conversationId: Id,
  pending: (index: TimelineIndex, message: Message) => boolean = () => false,
): Promise<void> {
  if (!timeline?.state.ready) return;
  let page: CursorPage<Message>;
  try {
    page = await deps.api.listMessages(conversationId, { limit: CATCH_UP_LIMIT });
  } catch {
    return;
  }
  const { index } = timeline;
  const fresh = page.data.filter((message) => index.slotOf(message.id) === undefined && !pending(index, message));
  for (const message of page.data) if (!fresh.includes(message)) index.update(message);
  const newest = index.last()?.message.position ?? 0;
  const after = fresh.filter((message) => message.position > newest || index.size === 0);
  if (after.length === 0) return;
  await renderAhead(deps.markdown, after, CATCH_UP_PARSE_DEADLINE_MS);
  for (const message of after) index.append(message);
}
