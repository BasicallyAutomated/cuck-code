/**
 * Settings › Workers (L.18; contributed through src/app/shell/settings-sections.ts with local mode's sections): other
 * computers on the person's network working for this app, through its worker gateway (contract
 * src/api/contract/machines.ts `WorkerGateway`).
 *
 *  - Accept workers: on by default (a worker still needs a one-time code from Machines to pair); off refuses every
 *    worker at connect, the paired ones too, and closes the gateway.
 *  - Where workers dial (`--hub`) and the certificate's fingerprint each worker pins (`--pin`): the exact command to
 *    run on the other computer, with the code from Machines in place of `<code>`.
 *  - While the LAN page is open with no password, a danger callout: anyone on the network can pair a worker or change
 *    the machines (allowed, never blocked; a password is strongly recommended, 2026-11-17).
 *
 * The same route answers this machine and the LAN page, so a phone sees and changes the same switch. Other instances
 * on the network (the swarm, ./SwarmSection.tsx) are their own section, under Settings › Connections.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { brand } from '#brand';
import type { WorkerGateway } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { Callout, CopyField, SettingRow, StateView, Switch, Text } from '@cuckcode/ui';
import { kebab } from '../../../lib/kebab.ts';
import { useMutationErrorToast } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/async-state.ts';

const WORKER_GATEWAY_QUERY_KEY = ['local-mode', 'worker-gateway'] as const;
/**
 * How often the gateway is read again while the section is open and the window is visible (the network can change
 * under it; no realtime event says so). Closing its settings group unmounts it, which stops the reads.
 */
const POLL_MS = 15_000;

/** The command people type: the brand's `app.cli.command`, else its slug (as the Machines panel says it). */
const command =
  (brand.app as { readonly name: string; readonly cli?: { readonly command: string } }).cli?.command ??
  kebab(brand.app.name);

export function WorkersSection() {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const status = useQuery({
    queryKey: WORKER_GATEWAY_QUERY_KEY,
    queryFn: ({ signal }) => api.getWorkerGateway({ signal }),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: (acceptWorkers: boolean) => api.updateWorkerGateway({ acceptWorkers }),
    onSuccess: (next: WorkerGateway) => {
      client.setQueryData(WORKER_GATEWAY_QUERY_KEY, next);
    },
    onError: failed(t('localMode.workers.saveFailed')),
  });
  const state = toAsyncState(status, () => {
    void status.refetch();
  });
  return (
    <>
      <SettingRow>
        <Text tone="muted">{t('localMode.workers.intro')}</Text>
      </SettingRow>
      <StateView state={state} label={t('localMode.workers.title')} errorTitle={t('localMode.workers.loadFailed')}>
        {(gateway) => (
          <>
            <SettingRow>
              <Switch
                label={t('localMode.workers.switchLabel')}
                description={describe(gateway, t)}
                checked={gateway.acceptWorkers}
                disabled={accept.isPending}
                onChange={(on) => {
                  accept.mutate(on);
                }}
              />
            </SettingRow>
            {gateway.warnings.includes('no-password') ? (
              <SettingRow>
                <Callout tone="danger">{t('localMode.workers.noPasswordWarning')}</Callout>
              </SettingRow>
            ) : null}
            {gateway.fingerprint === null ? null : (
              <SettingRow>
                <CopyField
                  label={t('localMode.workers.fingerprintLabel')}
                  description={t('localMode.workers.fingerprintHint')}
                  value={gateway.fingerprint}
                  copyLabel={t('localMode.workers.copy')}
                />
              </SettingRow>
            )}
            {gateway.running && gateway.url !== null && gateway.fingerprint !== null ? (
              <SettingRow>
                <CopyField
                  label={t('localMode.workers.pairLabel')}
                  value={String(
                    t('localMode.workers.pairCommand', {
                      command,
                      url: gateway.url,
                      fingerprint: gateway.fingerprint,
                    }),
                  )}
                  copyLabel={t('localMode.workers.copy')}
                />
              </SettingRow>
            ) : null}
          </>
        )}
      </StateView>
    </>
  );
}

function describe(gateway: WorkerGateway, t: ReturnType<typeof useCopy>): CopyText {
  if (!gateway.acceptWorkers) return t('localMode.workers.off');
  if (gateway.running && gateway.url !== null) return t('localMode.workers.on', { url: gateway.url });
  if (gateway.problem === 'bind-failed') return t('localMode.workers.bindFailed');
  if (gateway.problem === 'no-network') return t('localMode.workers.onNoNetwork');
  return t('localMode.workers.starting');
}

export const Component = WorkersSection;
