/**
 * The crew's live snapshot from a `SessionTransport` (its optional `crew` feed): null while the host sends none or
 * runs no subagents, so a view without one draws no crew bar. A snapshot belongs to the transport that sent it: after
 * a switch to another session, the old one's is never shown.
 */
import { useEffect, useState } from 'react';
import type { CrewSnapshot, SessionTransport } from '../adapters/session.ts';

export function useCrew(transport: Pick<SessionTransport, 'crew'> | null): CrewSnapshot | null {
  const [latest, setLatest] = useState<{ readonly from: object; readonly snapshot: CrewSnapshot } | null>(null);
  useEffect(() => {
    if (transport?.crew === undefined) return undefined;
    return transport.crew({
      update: (snapshot) => {
        setLatest({ from: transport, snapshot });
      },
    });
  }, [transport]);
  return latest !== null && latest.from === transport ? latest.snapshot : null;
}
