/**
 * The context AgentPartView reads (AgentPartsProvider supplies it): where actions go, which parts are busy, the
 * session's mode, live command output, the openers and renderer overrides. Without a provider every card is
 * read-only (no action buttons): a plain chat timeline shows coding parts as a record.
 */
import { createContext, use, useSyncExternalStore } from 'react';
import type { AgentPartsContextValue } from '../../types.ts';

const NONE: AgentPartsContextValue = {};

export const AgentPartsContext = createContext<AgentPartsContextValue>(NONE);

/** The nearest AgentPartsProvider's value (empty without one). For a team's own card that needs more of it. */
export function useAgentParts(): AgentPartsContextValue {
  return use(AgentPartsContext);
}

const noSubscribe = (): (() => void) => () => undefined;

/** Whether this part's action is being sent: from the provider's `live` store (re-renders this card only), else `busyIds`. */
export function useAgentPartBusy(partId: string): boolean {
  const { live, busyIds } = useAgentParts();
  const busy = useSyncExternalStore(live?.subscribe ?? noSubscribe, () => live?.isBusy(partId) ?? false);
  return live === undefined ? busyIds?.has(partId) === true : busy;
}

/** A command part's live output (`streamId`; null reads nothing): from the provider's `live` store, else `outputFor`. */
export function useCommandOutput(streamId: string | null): string | undefined {
  const { live, outputFor } = useAgentParts();
  const output = useSyncExternalStore(live?.subscribe ?? noSubscribe, () =>
    streamId === null ? undefined : live?.output(streamId),
  );
  if (streamId === null) return undefined;
  return live === undefined ? outputFor?.(streamId) : output;
}
