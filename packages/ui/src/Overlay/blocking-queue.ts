/**
 * The blocking-modal queue: at most ONE blocking modal shows at a time. Every `modal.open()` request and every
 * declarative `<Modal dismiss="required">` asks for the one slot; the rest wait, highest priority first, then in
 * the order they asked. A modal that holds the slot keeps it until it closes (nothing pre-empts a decision the user
 * is making); then the next one shows. Ordinary dialogs (`dismiss` `any`/`explicit`, opened declaratively) do not
 * queue: they may nest (a confirmation over a settings dialog).
 */
import { useEffect, useId, useSyncExternalStore } from 'react';
import type { OverlayPriority } from '../types.ts';

export type { OverlayPriority };

const RANK: Readonly<Record<OverlayPriority, number>> = { normal: 0, high: 1, critical: 2 };

interface Ticket {
  readonly id: number;
  readonly rank: number;
  /** The component that asked (useBlockingSlot), so it can tell when it holds the slot. */
  readonly owner: string;
}

let waiting: readonly Ticket[] = [];
let active: Ticket | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function promote(): void {
  if (active !== null || waiting.length === 0) return;
  // Highest rank first; equal ranks keep their order (ids grow).
  const next = waiting.reduce((best, ticket) => (ticket.rank > best.rank ? ticket : best));
  waiting = waiting.filter((ticket) => ticket !== next);
  active = next;
}

export function subscribeBlocking(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The id of the ticket that holds the slot (0: none). */
export const activeBlockingId = (): number => active?.id ?? 0;

/** How many modals wait behind the one showing. */
export const waitingBlockingCount = (): number => waiting.length;

/** The owner of the ticket that holds the slot ('' when none, or an imperative request). */
const activeOwner = (): string => active?.owner ?? '';

/** Asks for the slot; returns the ticket's id. It shows once `activeBlockingId()` is that id. */
export function requestBlocking(priority: OverlayPriority = 'normal', owner = ''): number {
  const ticket = { id: nextId++, rank: RANK[priority], owner };
  waiting = [...waiting, ticket];
  promote();
  notify();
  return ticket.id;
}

/** Gives the slot back (or leaves the line): the next waiting modal shows. Unknown ids are ignored. */
export function releaseBlocking(id: number): void {
  if (active?.id === id) active = null;
  else waiting = waiting.filter((ticket) => ticket.id !== id);
  promote();
  notify();
}

/** Whether this component's blocking modal may show: asks for the slot while `wanted`, holds it while shown. */
export function useBlockingSlot(wanted: boolean, priority: OverlayPriority = 'normal'): boolean {
  const owner = useId();
  useEffect(() => {
    if (!wanted) return undefined;
    const id = requestBlocking(priority, owner);
    return () => {
      releaseBlocking(id);
    };
  }, [wanted, priority, owner]);
  const holder = useSyncExternalStore(subscribeBlocking, activeOwner, activeOwner);
  return wanted && holder === owner;
}
