import type { Id } from './common.ts';

/** Whether someone is reachable now. `offline` is also what the server reports when it does not know. */
export type Presence = 'online' | 'away' | 'busy' | 'offline';

/** Human (`user`) or an AI participant (`assistant`, including bots). */
export type PersonKind = 'user' | 'assistant';

/** Someone who can take part in a conversation. Text fields are data, rendered as-is. */
export interface Person {
  readonly id: Id;
  readonly kind: PersonKind;
  readonly displayName: string;
  /** Remote image URL, loaded through the media proxy (`ApiClient.fetchImage`); null = show initials. */
  readonly avatarUrl: string | null;
  readonly presence: Presence;
}

export type ParticipantRole = 'owner' | 'admin' | 'member';

/** A person as a member of one conversation. */
export interface Participant extends Person {
  readonly role: ParticipantRole;
}
