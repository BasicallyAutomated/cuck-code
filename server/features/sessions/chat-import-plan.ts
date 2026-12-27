/**
 * How one Chat-tab conversation becomes a session's turns (one chat, step 14e, re-typed from a8f07a729; the import is
 * ./chat-import.ts). Pure: the import and its dry run read the rows, this decides.
 *
 * A conversation's messages are a tree (`parent_id`; `on_path` marks the branch on show, `active_child_id` each
 * message's chosen next one). A session's conversation is a line of turns that keep the turn they followed
 * (`parent_turn_id`, migration 0032, ./versions.ts), so the tree maps onto turns one to one:
 *
 *  - every reply is a turn: the person's words it answers are its input. A reply that already ran as a turn of the
 *    chat's agent session (its run key is the reply's id) IS that turn; any other (a chat from before the agent, or a
 *    session that is gone) gets a turn made from its words, whose id is the reply's own id;
 *  - the person's words nothing answered (a send that failed) are a turn of their own with no reply (id: theirs);
 *  - each turn follows the turn of the message its words follow (`:root` for the first), so an edit or a regenerate
 *    (a sibling) is another version of the same message (‹ 1/2 ›);
 *  - the branch on show stays in the conversation; every other turn is out (`rewound`), and the turns of one old
 *    branch share one `leftBy`, so switching back to that version brings its following conversation back with it.
 */

/** A chat message as the plan reads it. */
export interface ChatImportMessage {
  readonly id: string;
  readonly parentId: string | null;
  readonly activeChildId: string | null;
  readonly onPath: boolean;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly status: 'complete' | 'streaming' | 'stopped' | 'error';
  readonly model: string | null;
  /** Its reasoning, when it kept any (the reply's `thinking` parts, joined). */
  readonly thinking: string;
  /** The person's rating of a reply (`chat_feedback`), carried to the turn (./turn-feedback.ts). */
  readonly feedback: { readonly value: 'up' | 'down'; readonly reason: string | null } | null;
  readonly createdAt: number;
}

/** One turn the conversation becomes. */
export interface PlannedTurn {
  /** The turn's id: the one the reply already ran as, else the reply's (or the unanswered words') own. */
  readonly id: string;
  /** False: made from the chat's words (no turn ran it here). */
  readonly existing: boolean;
  /** The person's words (`input`) and the reply (null: nothing answered them). */
  readonly asked: ChatImportMessage;
  readonly reply: ChatImportMessage | null;
  /** The turn it follows (`ROOT` for a first one). */
  readonly parentTurnId: string;
  /** On the branch on show; otherwise taken out, with the turns of its old branch (`leftBy`). */
  readonly onPath: boolean;
  readonly leftBy: string | null;
}

/** The marker the plan's `leftBy` starts with (a later import may bring such a turn back: the person switched there). */
export const IMPORT_LEFT_BY = 'chat-import:';

/**
 * The turns of one conversation, in the order they began (`messages` in any order). `ranAs`: the turn each reply
 * ran as, by the reply's id (the session's run keys); `root`: the `parent_turn_id` of a first turn.
 */
export function planChatImport(
  messages: readonly ChatImportMessage[],
  ranAs: ReadonlyMap<string, string>,
  root: string,
): readonly PlannedTurn[] {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const children = new Map<string | null, ChatImportMessage[]>();
  for (const message of messages) {
    const parent = message.parentId !== null && byId.has(message.parentId) ? message.parentId : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(message);
    children.set(parent, siblings);
  }
  const replies = (asked: ChatImportMessage): readonly ChatImportMessage[] =>
    (children.get(asked.id) ?? []).filter((child) => child.role === 'assistant');
  // The turn a message closes: a reply's own, or the unanswered words' (null: words a reply answers).
  const turnIdOf = (message: ChatImportMessage): string | null => {
    if (message.role === 'assistant') return ranAs.get(message.id) ?? message.id;
    return replies(message).length === 0 ? message.id : null;
  };
  // The turn a person's words follow: that of the message before them (the active reply of words a reply answers).
  const followed = (asked: ChatImportMessage): string => {
    const before = asked.parentId === null ? undefined : byId.get(asked.parentId);
    if (before === undefined) return root;
    const own = turnIdOf(before);
    if (own !== null) return own;
    const shown = replies(before).find((reply) => reply.id === before.activeChildId) ?? replies(before).at(-1);
    return shown === undefined ? root : (ranAs.get(shown.id) ?? shown.id);
  };

  const turns: PlannedTurn[] = [];
  const planned = new Map<string, PlannedTurn>();
  // Parents before children: a turn's old branch is known once the turn it follows is planned.
  const queue = [...(children.get(null) ?? [])];
  while (queue.length > 0) {
    const message = queue.shift();
    if (message === undefined) break;
    queue.push(...(children.get(message.id) ?? []));
    const asked =
      message.role === 'user' ? message : message.parentId === null ? undefined : byId.get(message.parentId);
    if (asked?.role !== 'user') continue;
    const reply = message.role === 'assistant' ? message : null;
    if (reply === null && replies(asked).length > 0) continue;
    const id = reply === null ? asked.id : (ranAs.get(reply.id) ?? reply.id);
    const parentTurnId = followed(asked);
    const onPath = asked.onPath && (reply === null || reply.onPath);
    const parent = planned.get(parentTurnId);
    // An old branch's turns leave together: one that carries on the branch it follows (that turn's chosen next
    // words and their chosen reply) shares its `leftBy`; any other old one starts a branch of its own.
    const before = asked.parentId === null ? undefined : byId.get(asked.parentId);
    const carriesOn =
      parent !== undefined &&
      !parent.onPath &&
      [null, asked.id].includes(before?.activeChildId ?? null) &&
      (reply === null || asked.activeChildId === null || asked.activeChildId === reply.id);
    const leftBy = onPath ? null : carriesOn ? parent.leftBy : `${IMPORT_LEFT_BY}${id}`;
    const turn: PlannedTurn = {
      id,
      existing: reply !== null && ranAs.has(reply.id),
      asked,
      reply,
      parentTurnId,
      onPath,
      leftBy,
    };
    planned.set(id, turn);
    turns.push(turn);
  }
  return turns.sort((a, b) => a.asked.createdAt - b.asked.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
