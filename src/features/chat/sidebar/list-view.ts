/**
 * Messenger mode's two views of the conversation list (A2.40, UI-SPEC § 8): the assistant chats, or Messages. A list
 * mounted with no conversation open (the phone's list page, on Back) opens on the view of the conversation last
 * shown, which ConversationView and the list itself record here (this session only).
 */
export type ListView = 'assistant' | 'messages';

let last: ListView = 'assistant';

export const lastListView = (): ListView => last;

export function rememberListView(messenger: boolean): void {
  last = messenger ? 'messages' : 'assistant';
}
