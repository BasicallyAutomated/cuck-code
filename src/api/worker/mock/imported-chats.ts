/**
 * The mock's Chat-tab conversations as `node server/scripts/chat-import.ts --apply` leaves them (one chat, step 17c):
 * each assistant conversation is a projectless session whose turns are the conversation's pairs of words and reply
 * (server/features/sessions/chat-import-plan.ts). What a turn keeps of a reply is what the server keeps: its words, its
 * reasoning, its documents and apps, its sources (`citation` parts, turn-parts.ts); the tool calls and pictures of the
 * old row are not carried. A reply with other versions (an edit or a regenerate) becomes versions of the person's words: `<turn>:in`
 * ids that carry `versions`, the turn on show and the others kept off the branch (`ImportedVersions`), which
 * `switchCodeMessageVersion` swaps in.
 */
import type { Id, Message, MessagePart } from '../../contract/index.ts';
import { earlierVersions, IMPORTED_REPLY_PART_TYPES, IMPORTED_WORDS_SUFFIX } from '../../../mocks/chat.mock.ts';
import type { ImportedChat, ImportedVersions } from './code-workspace.ts';
import type { ChatStore } from './chat-store.ts';

/** The part kinds a turn keeps of a reply (documents, apps and sources beside its words and reasoning). */
const KEPT_REPLY_PARTS: ReadonlySet<string> = new Set(IMPORTED_REPLY_PART_TYPES);

const keptParts = (parts: readonly MessagePart[] | undefined): MessagePart[] | undefined =>
  parts?.filter((part) => KEPT_REPLY_PARTS.has(part.type));

/** The person's words of a turn: the turn's id (`<turn>:in`), their files kept. */
function wordsOf(user: Message, turnId: Id): Message {
  return { ...user, id: `${turnId}${IMPORTED_WORDS_SUFFIX}` };
}

/** A reply as its turn: the parts a turn keeps. */
function replyOf(reply: Message): Message {
  // Only the person's words carry versions.
  const { parts, versions: _versions, ...rest } = reply;
  const kept = keptParts(parts);
  return kept === undefined ? rest : { ...rest, parts: kept };
}

/** `messages` (the conversation's active path, oldest first) as turns, with the versions of the words that have any. */
function turnsOf(
  messages: readonly Message[],
  versionsOf: (reply: Message) => readonly Message[],
): { readonly turns: Message[]; readonly versions: ImportedVersions[] } {
  const turns: Message[] = [];
  const versions: ImportedVersions[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message === undefined) continue;
    const reply = messages[index + 1];
    // Words nothing answered are a turn of their own (their id), and so is a reply nothing asked after.
    if (message.role !== 'user' || reply?.role !== 'assistant') {
      turns.push(message);
      continue;
    }
    index += 1;
    const earlier = versionsOf(reply);
    const user = wordsOf(message, reply.id);
    if (earlier.length === 0) {
      turns.push(user, replyOf(reply));
      continue;
    }
    // The reply's other versions are other turns for the same words, oldest first; the one on show is last.
    const ids = [...earlier.map((one) => `${one.id}${IMPORTED_WORDS_SUFFIX}`), user.id];
    const shown = (at: number, words: Message): Message => ({ ...words, versions: { ids, index: at } });
    const tails = [
      ...earlier.map((one, at) => [shown(at, wordsOf(message, one.id)), replyOf(one)]),
      [shown(earlier.length, user), replyOf(reply)],
    ].map((tail) => tail.map((one, at) => ({ ...one, position: turns.length + at + 1 })));
    versions.push({ at: turns.length, ids, tails });
    turns.push(...(tails.at(-1) ?? []));
  }
  return { turns, versions };
}

/** The chat store's conversations that carry an imported session (src/mocks/chat.mock.ts), as the workspace holds them. */
export function importedChatsOf(chat: ChatStore, seed: number): readonly ImportedChat[] {
  const chats: ImportedChat[] = [];
  const all = chat.conversations.summaries();
  for (let index = 0; index < all.length; index += 1) {
    const summary = all.at(index);
    if (summary.session?.imported !== true) continue;
    const record = chat.conversations.get(summary.id);
    if (record === undefined) continue;
    const made = (): { readonly turns: Message[]; readonly versions: ImportedVersions[] } =>
      turnsOf(chat.conversations.thread(record.id)?.slice(1) ?? [], (reply) =>
        earlierVersions(seed, record.id, reply.position, record.messageCount),
      );
    chats.push({
      sessionId: summary.session.id,
      title: record.title,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      messageCount: record.messageCount,
      pinned: record.pinned,
      made,
    });
  }
  return chats;
}
