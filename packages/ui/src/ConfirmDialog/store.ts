/**
 * useConfirm's questions: the `confirm` preset of the imperative modals (../Modal/store.ts), shown by ModalHost. At
 * most one question is open: a new request answers the previous one `false` (they share the `confirm` key), and it
 * waits behind another blocking modal (the queue) like any imperative modal.
 */
import type { ConfirmOptions } from '../types.ts';
import { registerModalHost } from '../Modal/asked.ts';
import { ModalHost } from '../Modal/ModalHost.tsx';
import { confirmConfig, getModalEntries, openModalConfig, settleModal } from '../Modal/store.ts';

/** Answers the open question (later answers to the same question are ignored). */
export function settleConfirm(confirmed: boolean): void {
  const entry = getModalEntries().find((item) => item.config.key === 'confirm');
  if (entry !== undefined) settleModal(entry.id, confirmed);
}

export function requestConfirm(options: ConfirmOptions): Promise<boolean> {
  // The asker brings the host that draws the question (../Modal/asked.ts: the entry's gate renders it).
  registerModalHost(ModalHost);
  return openModalConfig(confirmConfig(options));
}

const confirm = (options: ConfirmOptions): Promise<boolean> => requestConfirm(options);

/** Stable identity: safe in effect and callback dependency lists. */
export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  return confirm;
}
