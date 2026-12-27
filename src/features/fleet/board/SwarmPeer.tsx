/**
 * A machine that is another copy of the app on this network (the LAN swarm, L.23): its row says so in plain text,
 * and its card says whose it is and that its own ceiling for this app decides what runs there. Read from /v1/swarm
 * (the instances this app is linked to, by machine id); when the swarm cannot be read, no machine is marked.
 */
import { Text } from '@cuckcode/ui';
import { useCopy } from '../../../copy/index.ts';
import { useSwarmPeer } from './use-swarm-peer.ts';

/** The row's plain-text mark (the state chip stays the row's one chip). */
export function SwarmPeerTag({ machineId }: { readonly machineId: string }) {
  const t = useCopy();
  const peer = useSwarmPeer(machineId);
  if (peer === null) return null;
  return (
    <Text size="sm" tone="subtle">
      {t('fleet.swarm.tag')}
    </Text>
  );
}

/** The card's line: whose it is and where it serves. */
export function SwarmPeerNote({ machineId }: { readonly machineId: string }) {
  const t = useCopy();
  const peer = useSwarmPeer(machineId);
  if (peer === null) return null;
  return (
    <Text size="sm" tone="subtle">
      {peer.url === null
        ? t('fleet.swarm.noteNoUrl', { name: peer.name })
        : t('fleet.swarm.note', { name: peer.name, url: peer.url })}
    </Text>
  );
}
