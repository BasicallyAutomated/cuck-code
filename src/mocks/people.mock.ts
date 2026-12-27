/**
 * The people of the mock universe: the signed-in user (the profile's identity), the assistant, and a few
 * other people for messenger conversations (src/mocks/realtime.mock.ts). Display names are data.
 */
import type { Participant, Person } from '../api/contract/index.ts';
import { PROFILE_AVATAR_URL, MOCK_PERSON } from './person.mock.ts';

/** The signed-in user as a participant (same id and name as GET /v1/me). */
export const MOCK_ME: Participant = {
  id: MOCK_PERSON.id,
  kind: 'user',
  displayName: MOCK_PERSON.displayName,
  avatarUrl: PROFILE_AVATAR_URL,
  presence: 'online',
  role: 'owner',
};

/** The AI assistant of every `assistant` conversation. */
export const MOCK_ASSISTANT: Participant = {
  id: 'assistant',
  kind: 'assistant',
  displayName: '{appName}',
  avatarUrl: null,
  presence: 'online',
  role: 'member',
};

/** Other people (messenger mode). */
export const MOCK_PEOPLE: readonly Person[] = [
  { id: 'person-sam', kind: 'user', displayName: 'Sam Rivera', avatarUrl: null, presence: 'online' },
  { id: 'person-alex', kind: 'user', displayName: 'Alex Chen', avatarUrl: null, presence: 'away' },
  { id: 'person-jordan', kind: 'user', displayName: 'Jordan Okafor', avatarUrl: null, presence: 'offline' },
];

/** The participants of an `assistant` conversation. */
export const ASSISTANT_PARTICIPANTS: readonly Participant[] = [MOCK_ME, MOCK_ASSISTANT];

export function asParticipant(person: Person, role: Participant['role'] = 'member'): Participant {
  return { ...person, role };
}
