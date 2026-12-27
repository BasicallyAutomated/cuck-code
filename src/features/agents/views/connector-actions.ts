/**
 * What a connector's sheet can do: Connect (asks the backend for its sign-in page; the sheet then offers it as an
 * external link, opened by the user's own click so no popup blocker stands in the way and the platform's allowlist
 * applies; the connector connects on its own once the user finishes there, and the lists follow it), Check again
 * (refresh), switch it on or off, Remove. Each writes the server's answer into the list and the record.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { Connector, ConnectorDetails } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useAnnounce } from '@cuckcode/ui';
import { AGENTS_KEYS } from '../queries.ts';
import { removeFrom, upsertIn, useAgentMutation } from '../use-agents.ts';

const KEYS = {
  connect: ['agents', 'connectors', 'connect'],
  refresh: ['agents', 'connectors', 'refresh'],
  toggle: ['agents', 'connectors', 'toggle'],
  remove: ['agents', 'connectors', 'remove'],
} as const;

const toConnector = ({ tools: _tools, ...connector }: ConnectorDetails): Connector => connector;

/** Writes a connector's new state into its record, the list and (its tools changed) the tool registry. */
export function writeConnector(next: ConnectorDetails, client: QueryClient): void {
  client.setQueryData(AGENTS_KEYS.connector(next.id), next);
  upsertIn(client, AGENTS_KEYS.connectors, 'connectors', toConnector(next), 'end');
  void client.invalidateQueries({ queryKey: AGENTS_KEYS.tools });
}

export function useConnectorActions() {
  const t = useCopy();
  const announce = useAnnounce();
  const connect = useAgentMutation({
    mutationKey: KEYS.connect,
    run: (api, connector: Connector) => api.authorizeConnector(connector.id),
    failureTitle: 'agents.connectors.connectFailed',
    onSuccess: (_authorization, connector, client) => {
      announce(t('agents.connectors.connecting'));
      // The backend now waits for the sign-in: follow the record and the list until it connects.
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.connector(connector.id) });
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.connectors, exact: true });
    },
  });
  const refresh = useAgentMutation({
    mutationKey: KEYS.refresh,
    run: (api, connector: Connector) => api.refreshConnector(connector.id),
    failureTitle: 'agents.connectors.refreshFailed',
    onSuccess: (next, _vars, client) => {
      writeConnector(next, client);
    },
  });
  const toggle = useAgentMutation({
    mutationKey: KEYS.toggle,
    run: (api, { connector, enabled }: { readonly connector: Connector; readonly enabled: boolean }) =>
      api.updateConnector(connector.id, { enabled }),
    onSuccess: (next, _vars, client) => {
      writeConnector(next, client);
    },
  });
  const remove = useAgentMutation({
    mutationKey: KEYS.remove,
    run: (api, connector: Connector) => api.deleteConnector(connector.id),
    failureTitle: 'agents.common.deleteFailed',
    onSuccess: (result, connector, client) => {
      removeFrom(client, AGENTS_KEYS.connectors, 'connectors', result.id);
      client.removeQueries({ queryKey: AGENTS_KEYS.connector(result.id) });
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.tools });
      announce(t('agents.connectors.removed', { name: connector.name }));
    },
  });
  return { connect, refresh, toggle, remove };
}
