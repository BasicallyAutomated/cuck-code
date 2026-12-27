/**
 * The tests-first card served by the api (A5.10), for the open session: ./TestsFirstCard.tsx over ./api-source.ts.
 * The server checks the agent's work when a turn ends (proves the tests fail, or that the approved ones pass), a few
 * seconds after the reply is over: the card reads again when the agent stops, and twice more after.
 */
import { useQueryClient } from '@tanstack/react-query';
import { EmptyState } from '@cuckcode/ui';
import { useEffect, useMemo } from 'react';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { selectRunning, selectSessionId, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { apiTestsFirstSource } from './api-source.ts';
import { TestsFirstContext } from './source.ts';
import { TestsFirstCard } from './TestsFirstCard.tsx';

/** When the card reads again after a reply ends (the server's check runs after it). */
const REREAD_AFTER_MS = [0, 2_000, 6_000] as const;

export function ServedTestsFirst() {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const { agent } = useWorkspace();
  const sessionId = useAgentSelector(agent, selectSessionId);
  const source = useMemo(() => apiTestsFirstSource(api), [api]);
  const running = useAgentSelector(agent, selectRunning);
  useEffect(() => {
    if (running || sessionId === null) return undefined;
    const timers = REREAD_AFTER_MS.map((ms) =>
      setTimeout(() => {
        void client.invalidateQueries({ queryKey: [...CODE_QUERY_KEY, 'work-together', 'tests-first', sessionId] });
      }, ms),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [client, running, sessionId]);
  if (sessionId === null)
    return (
      <EmptyState icon="archive" title={t('code.testsFirst.label')} description={t('code.testsFirst.noSession')} />
    );
  return (
    <TestsFirstContext value={source}>
      <TestsFirstCard sessionId={sessionId} />
    </TestsFirstContext>
  );
}
