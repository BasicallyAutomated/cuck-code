/**
 * Settings › Workers › Instances on this network › Working together (L.23 part 1; contract src/api/contract/swarm.ts):
 * what the instances connected now share. Each keeps its own data; this view reads theirs over the paired connection.
 *
 *  - The open work of this app's queue and every connected instance's: post work here for any session on the network,
 *    take an item (it is held once, whoever asks first), say it is done, or give it back.
 *  - The latest posts of the other instances' rooms (this app's own room is the project's Room tab). They inform only.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SwarmWorkItem, SwarmWorkView } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Inline, SettingRow, Stack, StateView, Text, TextField } from '@cuckcode/ui';
import { useMutationErrorToast } from '../../mutation-toast.ts';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/async-state.ts';

const WORK_QUERY_KEY = ['local-mode', 'swarm', 'work'] as const;
const ROOM_QUERY_KEY = ['local-mode', 'swarm', 'room'] as const;
/** Read again this often while paired, the section open and the window visible (no realtime event covers them). */
const POLL_MS = 15_000;

export function SwarmTogether() {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const work = useQuery({
    queryKey: WORK_QUERY_KEY,
    queryFn: ({ signal }) => api.listSwarmWork({ signal }),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const room = useQuery({
    queryKey: ROOM_QUERY_KEY,
    queryFn: ({ signal }) => api.getSwarmRoom({ signal }),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const [title, setTitle] = useState('');
  const refresh = (): void => {
    void client.invalidateQueries({ queryKey: WORK_QUERY_KEY });
  };
  const post = useMutation({
    mutationFn: () => api.postSwarmWork({ title: title.trim() }),
    onSuccess: () => {
      setTitle('');
      refresh();
    },
    onError: failed(t('localMode.swarm.together.postFailed')),
  });
  const workState = toAsyncState(work, () => {
    void work.refetch();
  });
  const roomState = toAsyncState(room, () => {
    void room.refetch();
  });
  return (
    <>
      <SettingRow description={t('localMode.swarm.together.intro')}>
        <Text weight="semibold">{t('localMode.swarm.together.title')}</Text>
      </SettingRow>
      <StateView
        state={workState}
        label={t('localMode.swarm.together.workTitle')}
        errorTitle={t('localMode.swarm.together.loadFailed')}
      >
        {(view) => (
          <>
            <SettingRow
              description={
                view.connected.length === 0
                  ? t('localMode.swarm.together.none')
                  : t('localMode.swarm.together.connected', { names: view.connected.map((c) => c.name).join(', ') })
              }
            >
              <Inline align="end" wrap>
                <TextField
                  label={t('localMode.swarm.together.workLabel')}
                  value={title}
                  autoComplete="off"
                  placeholder={t('localMode.swarm.together.workPlaceholder')}
                  onChange={setTitle}
                />
                <Button
                  variant="secondary"
                  loading={post.isPending}
                  disabled={title.trim() === '' || title.trim().length > 200}
                  onClick={() => {
                    post.mutate();
                  }}
                >
                  {t('localMode.swarm.together.post')}
                </Button>
              </Inline>
            </SettingRow>
            {view.items.length === 0 ? (
              <SettingRow>
                <Text tone="muted">{t('localMode.swarm.together.workEmpty')}</Text>
              </SettingRow>
            ) : (
              view.items.map((item) => <WorkRow key={item.id} item={item} view={view} onChange={refresh} />)
            )}
          </>
        )}
      </StateView>
      <StateView
        state={roomState}
        label={t('localMode.swarm.together.roomTitle')}
        errorTitle={t('localMode.swarm.together.loadFailed')}
      >
        {(view) => (
          <SettingRow description={t('localMode.swarm.together.roomHint')}>
            <Stack gap="2">
              <Text weight="semibold">{t('localMode.swarm.together.roomTitle')}</Text>
              {view.posts.length === 0 ? (
                <Text tone="muted">{t('localMode.swarm.together.roomEmpty')}</Text>
              ) : (
                view.posts.slice(-10).map((post) => (
                  <Text key={`${post.instanceId}/${post.id}`}>
                    {t('localMode.swarm.together.postFrom', { from: post.from, instance: post.instanceName })}{' '}
                    {post.text}
                  </Text>
                ))
              )}
            </Stack>
          </SettingRow>
        )}
      </StateView>
    </>
  );
}

function WorkRow({ item, view, onChange }: { item: SwarmWorkItem; view: SwarmWorkView; onChange: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const failed = useMutationErrorToast();
  const where =
    item.instanceId === view.self.instanceId
      ? view.self.name
      : (view.connected.find((c) => c.instanceId === item.instanceId)?.name ?? item.instanceId);
  const mine = item.holder === `${view.self.instanceId}/person`;
  const take = useMutation({
    mutationFn: () => api.claimSwarmWork(item.id, { instanceId: item.instanceId }),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.together.takeFailed', { title: item.title })),
  });
  const done = useMutation({
    mutationFn: () => api.completeSwarmWork(item.id, { instanceId: item.instanceId, result: '' }),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.together.doneFailed', { title: item.title })),
  });
  const giveBack = useMutation({
    mutationFn: () => api.releaseSwarmWork(item.id, { instanceId: item.instanceId }),
    onSuccess: onChange,
    onError: failed(t('localMode.swarm.together.releaseFailed', { title: item.title })),
  });
  const description =
    item.state === 'claimed'
      ? t('localMode.swarm.together.heldBy', { where, name: item.holderName ?? '' })
      : t('localMode.swarm.together.where', { where, by: item.postedBy });
  return (
    <SettingRow description={description}>
      <Inline justify="between" align="center" wrap>
        <Text>{item.title}</Text>
        {item.state === 'queued' ? (
          <Button
            variant="secondary"
            loading={take.isPending}
            onClick={() => {
              take.mutate();
            }}
          >
            {t('localMode.swarm.together.take')}
          </Button>
        ) : mine ? (
          <Inline>
            <Button
              variant="primary"
              loading={done.isPending}
              onClick={() => {
                done.mutate();
              }}
            >
              {t('localMode.swarm.together.done')}
            </Button>
            <Button
              variant="ghost"
              loading={giveBack.isPending}
              onClick={() => {
                giveBack.mutate();
              }}
            >
              {t('localMode.swarm.together.giveBack')}
            </Button>
          </Inline>
        ) : null}
      </Inline>
    </SettingRow>
  );
}
