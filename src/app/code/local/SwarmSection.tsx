/**
 * Settings › Connections › Instances on this network (L.23; contract src/api/contract/swarm.ts; its own section since
 * the settings groups, it was under Workers): other copies of the app found on this machine's network (the LAN page's interface), the ones this app uses, and the ones allowed to use
 * this machine at this machine's ceiling for each.
 *
 *  - Make a code here so another instance can use this machine; type another instance's code next to its name to
 *    use it. The code carries a tag of that instance's certificate, so it only ever goes to the one that made it.
 *  - Each instance using this machine gets this machine's ceiling: Sandbox by default, Direct lets its sessions run
 *    commands here as you (the owner's choice to make; 2026-11-17: sandbox optional, on by default).
 *  - Paired, the instances work together (./SwarmTogether.tsx): their rooms and their work queues; and this box's own
 *    rule for changes asked over the swarm, off by default, with every change asked (./SwarmChanges.tsx).
 *  - While the LAN page is open with no password, a danger callout (allowed, never blocked; a password is strongly
 *    recommended).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MachineAccessLevel, SwarmInstance, SwarmPeer, SwarmStatus } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Button,
  Callout,
  CopyField,
  Inline,
  Select,
  SettingRow,
  Stack,
  StateView,
  Text,
  TextField,
} from '@cuckcode/ui';
import { useMutationErrorToast } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/async-state.ts';
import { SwarmChanges } from './SwarmChanges.tsx';
import { SwarmTogether } from './SwarmTogether.tsx';

const SWARM_QUERY_KEY = ['local-mode', 'swarm'] as const;
/**
 * Beacons come every few seconds, but no realtime event says one arrived: the list is read again this often while the
 * section is open and the window visible (closing its settings group unmounts it, which stops the reads).
 */
const POLL_MS = 15_000;
const CEILINGS: readonly MachineAccessLevel[] = ['none', 'sandbox', 'direct', 'full'];

export function SwarmSection() {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const status = useQuery({
    queryKey: SWARM_QUERY_KEY,
    queryFn: ({ signal }) => api.getSwarm({ signal }),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const store = (next: SwarmStatus): void => {
    client.setQueryData(SWARM_QUERY_KEY, next);
  };
  const [code, setCode] = useState<string | null>(null);
  const makeCode = useMutation({
    mutationFn: () => api.createSwarmPairingCode(),
    onSuccess: (made) => {
      setCode(made.code);
    },
    onError: failed(t('localMode.swarm.codeFailed')),
  });
  const state = toAsyncState(status, () => {
    void status.refetch();
  });
  return (
    <>
      <SettingRow>
        <Text tone="muted">{t('localMode.swarm.intro')}</Text>
      </SettingRow>
      <StateView state={state} label={t('localMode.swarm.title')} errorTitle={t('localMode.swarm.loadFailed')}>
        {(swarm) => (
          <>
            {swarm.warnings.includes('no-password') ? (
              <SettingRow>
                <Callout tone="danger">{t('localMode.swarm.noPasswordWarning')}</Callout>
              </SettingRow>
            ) : null}
            <SettingRow description={describe(swarm, t)}>
              <Text weight="semibold">{t('localMode.swarm.self', { name: swarm.self.name })}</Text>
            </SettingRow>
            <SettingRow description={t('localMode.swarm.codeHint')}>
              <Stack gap="2">
                <Inline>
                  <Button
                    variant="secondary"
                    loading={makeCode.isPending}
                    onClick={() => {
                      makeCode.mutate();
                    }}
                  >
                    {t('localMode.swarm.makeCode')}
                  </Button>
                </Inline>
                {code === null ? null : (
                  <CopyField
                    label={t('localMode.swarm.codeLabel')}
                    value={code}
                    copyLabel={t('localMode.swarm.copy')}
                  />
                )}
              </Stack>
            </SettingRow>
            {swarm.instances.length === 0 ? (
              <SettingRow>
                <Text tone="muted">{t('localMode.swarm.alone')}</Text>
              </SettingRow>
            ) : (
              swarm.instances.map((instance) => (
                <InstanceRow key={instance.instanceId} instance={instance} onChange={store} />
              ))
            )}
            {swarm.peers.map((peer) => (
              <PeerRow key={peer.peerId} peer={peer} onChange={store} />
            ))}
            {swarm.instances.some((instance) => instance.linked) || swarm.peers.length > 0 ? (
              <>
                <SwarmTogether />
                <SwarmChanges swarm={swarm} onChange={store} />
              </>
            ) : null}
          </>
        )}
      </StateView>
    </>
  );
}

function describe(swarm: SwarmStatus, t: ReturnType<typeof useCopy>): CopyText {
  if (swarm.interface === null) return t('localMode.swarm.noNetwork');
  return t('localMode.swarm.onNetwork', { name: swarm.interface.name, network: swarm.interface.network });
}

function InstanceRow({ instance, onChange }: { instance: SwarmInstance; onChange: (next: SwarmStatus) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const failed = useMutationErrorToast();
  const [typed, setTyped] = useState('');
  const join = useMutation({
    mutationFn: () => api.joinSwarmInstance({ instanceId: instance.instanceId, code: typed }),
    onSuccess: (next) => {
      setTyped('');
      onChange(next);
    },
    onError: failed(t('localMode.swarm.joinFailed', { name: instance.name })),
  });
  const leave = useMutation({
    mutationFn: () => api.removeSwarmLink(instance.instanceId),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.leaveFailed', { name: instance.name })),
  });
  if (instance.linked) {
    return (
      <SettingRow description={linkState(instance, t)}>
        <Inline justify="between" align="center">
          <Text>{t('localMode.swarm.using', { name: instance.name })}</Text>
          <Button
            variant="ghost"
            loading={leave.isPending}
            onClick={() => {
              leave.mutate();
            }}
          >
            {t('localMode.swarm.stopUsing')}
          </Button>
        </Inline>
      </SettingRow>
    );
  }
  return (
    <SettingRow description={instance.accepting ? t('localMode.swarm.seen') : t('localMode.swarm.notAccepting')}>
      <Inline align="end" wrap>
        <TextField
          label={t('localMode.swarm.joinLabel', { name: instance.name })}
          value={typed}
          autoComplete="off"
          placeholder={t('localMode.swarm.codePlaceholder')}
          disabled={!instance.accepting}
          onChange={setTyped}
        />
        <Button
          variant="primary"
          loading={join.isPending}
          disabled={!instance.accepting || typed.trim().length < 12}
          onClick={() => {
            join.mutate();
          }}
        >
          {t('localMode.swarm.join')}
        </Button>
      </Inline>
    </SettingRow>
  );
}

function linkState(instance: SwarmInstance, t: ReturnType<typeof useCopy>): CopyText {
  if (instance.online) return t('localMode.swarm.linkOnline');
  if (instance.problem === 'not-accepting') return t('localMode.swarm.linkNotAccepting');
  if (instance.problem === 'revoked' || instance.problem === 'refused') return t('localMode.swarm.linkRefused');
  return t('localMode.swarm.linkOffline');
}

function PeerRow({ peer, onChange }: { peer: SwarmPeer; onChange: (next: SwarmStatus) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const failed = useMutationErrorToast();
  const ceiling = useMutation({
    mutationFn: (next: MachineAccessLevel) => api.updateSwarmPeer(peer.peerId, { ceiling: next }),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.ceilingFailed', { name: peer.name })),
  });
  const remove = useMutation({
    mutationFn: () => api.removeSwarmPeer(peer.peerId),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.removeFailed', { name: peer.name })),
  });
  return (
    <SettingRow description={t(`localMode.swarm.ceilingHint.${peer.ceiling}`)}>
      <Inline align="end" justify="between" wrap>
        <Select<MachineAccessLevel>
          label={t('localMode.swarm.peerLabel', { name: peer.name })}
          value={peer.ceiling}
          disabled={ceiling.isPending}
          options={CEILINGS.map((level) => ({ value: level, label: t(`localMode.swarm.ceiling.${level}`) }))}
          onChange={(next) => {
            ceiling.mutate(next);
          }}
        />
        <Button
          variant="danger"
          loading={remove.isPending}
          onClick={() => {
            remove.mutate();
          }}
        >
          {t('localMode.swarm.remove')}
        </Button>
      </Inline>
    </SettingRow>
  );
}

export const Component = SwarmSection;
