/**
 * LLM Chat's turn (C2.2 pins it): one conversation, no sandbox until a request needs one (it borrows one, A2.10),
 * the read-mostly folders by default.
 */
import type { SurfaceProfile } from './types.ts';

export const CHAT_PROFILE: SurfaceProfile = {
  name: 'chat',
  toolFolders: ['web', 'memory', 'planning'],
  layout: 'conversation',
  sandbox: 'borrowed',
  defaultMode: 'ask',
  maxStepsPerTurn: 40,
  historyTurns: 30,
};
