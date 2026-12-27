import type { Message } from '../../api/contract/index.ts';

/** A failed turn's error belongs to its row (the latest reply, failed): the chat's own note is only for the others. */
export const errorHasRow = (messages: readonly Message[]): boolean => {
  const last = messages.at(-1);
  return last?.role === 'assistant' && last.status === 'error';
};
