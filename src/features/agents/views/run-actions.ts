/** Cancelling a run (its card and its sheet): the answer replaces it in the list and its record. */
import type { AgentRun } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useAnnounce } from '@cuckcode/ui';
import { AGENTS_KEYS } from '../queries.ts';
import { upsertIn, useAgentMutation } from '../use-agents.ts';

const CANCEL_KEY = ['agents', 'runs', 'cancel'] as const;

/** Cancels a run; the answer replaces it in the list and its record. */
export function useCancelRun() {
  const announce = useAnnounce();
  const t = useCopy();
  return useAgentMutation({
    mutationKey: CANCEL_KEY,
    run: (api, run: AgentRun) => api.cancelAgentRun(run.id),
    failureTitle: 'agents.runs.cancelFailed',
    onSuccess: (run, _vars, client) => {
      upsertIn(client, AGENTS_KEYS.runs, 'runs', run);
      client.setQueryData(AGENTS_KEYS.run(run.id), run);
      announce(t('agents.runs.cancelled'));
    },
  });
}
