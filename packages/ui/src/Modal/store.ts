/**
 * The imperative modals' requests: `useModal().open(config)` (./api.ts) and `useConfirm()` (its `confirm` preset) put
 * a request here and await its value; ModalHost (mounted once, in UiProvider) shows the one that holds the blocking slot
 * (../Overlay/blocking-queue.ts). So two imperative modals never stack: the next one shows when the first is
 * answered, highest priority first. A request with a `key` replaces the earlier one with that key (it resolves
 * with its `dismissValue`): useConfirm's "a second question answers the first one false".
 *
 * It loads with its first caller (a feature's useConfirm or useModal), never with the entry: UiProvider only follows
 * ./asked.ts. The `confirm` preset is built here because useConfirm must not wait for another chunk. The API, the agent policy and the other
 * presets live in ./api.ts and ./presets.ts.
 */
import { useSyncExternalStore } from 'react';
import { t } from '../adapters/strings.ts';
import type { ConfirmOptions, ModalConfig } from '../types.ts';
import { releaseBlocking, requestBlocking } from '../Overlay/blocking-queue.ts';
import { CONFIRM_DISMISS } from '../Overlay/dismiss.ts';
import { markModalAsked } from './asked.ts';

export interface ModalEntry {
  readonly id: number;
  readonly ticket: number;
  readonly config: ModalConfig<unknown>;
  readonly settle: (value: unknown) => void;
}

let entries: readonly ModalEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeModals(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Every request not yet answered (the shown one and those waiting). */
export const getModalEntries = (): readonly ModalEntry[] => entries;

export function useModalEntries(): readonly ModalEntry[] {
  return useSyncExternalStore(subscribeModals, getModalEntries, getModalEntries);
}

/** Answers a request (later answers to it are ignored); the next waiting one shows. */
export function settleModal(id: number, value: unknown): void {
  const entry = entries.find((item) => item.id === id);
  if (entry === undefined) return;
  entries = entries.filter((item) => item !== entry);
  releaseBlocking(entry.ticket);
  notify();
  entry.settle(value);
}

/** Shows a modal (when its turn comes) and resolves with the user's answer. */
export function openModalConfig<R>(config: ModalConfig<R>): Promise<R> {
  const loose = config as ModalConfig<unknown>;
  markModalAsked();
  if (config.key !== undefined) {
    for (const entry of entries) if (entry.config.key === config.key) settleModal(entry.id, entry.config.dismissValue);
  }
  return new Promise<R>((resolve) => {
    const entry: ModalEntry = {
      id: nextId++,
      ticket: requestBlocking(config.priority ?? 'normal'),
      config: loose,
      settle: (value) => {
        resolve(value as R);
      },
    };
    entries = [...entries, entry];
    notify();
  });
}

/** The `confirm` preset (useConfirm): an alert dialog, Cancel first and focused, Escape cancels. */
export function confirmConfig(options: ConfirmOptions): ModalConfig<boolean> {
  return {
    title: options.title,
    ...(options.description === undefined ? {} : { description: options.description }),
    actions: [
      {
        id: 'cancel',
        label: options.cancelLabel ?? t('ui.confirm.cancel'),
        variant: 'ghost',
        value: false,
        focus: true,
      },
      {
        id: 'confirm',
        label: options.confirmLabel,
        variant: options.tone === 'danger' ? 'danger' : 'primary',
        value: true,
      },
    ],
    dismiss: CONFIRM_DISMISS,
    dismissValue: false,
    size: 'sm',
    key: 'confirm',
    ui: 'confirm-dialog',
  };
}
