/**
 * The room panel (A2.41): the open project's coordination room or its organisation's, in the four states of
 * GET …/room (loading, error, empty, the posts). Above the posts: what is held now (each with Release when the
 * person may end it) and the lead agent; below them the composer. A person's post reaches every agent in the room at
 * its next step boundary.
 */
import { Button, Heading, Inline, ScrollArea, SegmentedControl, Select, Stack, StateView, Text } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import type { RoomPost, RoomScope, RoomView as RoomData } from '../../../../api/contract/index.ts';
import { formatCount, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { RoomComposer } from './RoomComposer.tsx';
import { RoomPostItem } from './RoomPostItem.tsx';
import { useRoom, useRoomControls } from './use-room.ts';

const NO_LEAD = '';

/** The open project's room (the side bar's panel). */
export function RoomView() {
  const { project } = useWorkspace();
  return <RoomPanel projectId={project.id} />;
}

export function RoomPanel({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const [scope, setScope] = useState<RoomScope>('project');
  const query = useRoom(projectId, scope);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <ScrollArea label={t('room.title')} focusable>
      <Stack as="section" gap="4" aria-labelledby="room-title">
        <Stack gap="2">
          <Heading level={2} size="lg" id="room-title">
            {t('room.title')}
          </Heading>
          <Text tone="subtle">{t('room.intro')}</Text>
          <SegmentedControl<RoomScope>
            label={t('room.scopeLabel')}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'project', label: t('room.scope.project') },
              { value: 'org', label: t('room.scope.org') },
            ]}
          />
        </Stack>
        <StateView
          state={state}
          label={t('room.regionLabel')}
          isEmpty={() => false}
          empty={{ icon: 'message', title: t('room.empty.title'), description: t('room.empty.description') }}
          errorTitle={t('room.errorTitle')}
        >
          {(data) => <RoomBody projectId={projectId} scope={scope} data={data} />}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

function RoomBody(props: { readonly projectId: string; readonly scope: RoomScope; readonly data: RoomData }) {
  const t = useCopy();
  const { data } = props;
  return (
    <Stack gap="4">
      <Holding {...props} />
      <Lead {...props} />
      <Text size="sm" tone="subtle">
        {data.agents.length === 0
          ? t('room.agents.none')
          : t('room.agents.title', { count: formatCount(data.agents.length) })}
      </Text>
      {data.posts.length === 0 ? (
        <Text tone="subtle">{t('room.empty.description')}</Text>
      ) : (
        <Stack as="ol" gap="3" aria-label={t('room.regionLabel')}>
          {data.posts.map((post) => (
            <RoomPostItem key={post.id} post={post} />
          ))}
        </Stack>
      )}
      <RoomComposer
        key={`${props.projectId}:${props.scope}`}
        projectId={props.projectId}
        scope={props.scope}
        view={data}
      />
    </Stack>
  );
}

/** Who may end a claim from here: its person (theirs or their agent's), or anyone who works on the project. */
const mayRelease = (post: RoomPost, data: RoomData): boolean => data.canLead || post.author.personId === data.you;

function Holding(props: { readonly projectId: string; readonly scope: RoomScope; readonly data: RoomData }) {
  const t = useCopy();
  const controls = useRoomControls(props.projectId, props.scope);
  return (
    <Stack gap="2" as="section" aria-labelledby="room-holding-title">
      <Heading level={3} size="sm" id="room-holding-title">
        {t('room.holding.title')}
      </Heading>
      {props.data.holding.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('room.holding.none')}
        </Text>
      ) : (
        <Stack as="ul" gap="3">
          {props.data.holding.map((post) => (
            <Inline key={post.id} gap="2" align="center" wrap>
              <Stack as="div" gap="1">
                <RoomPostItem post={post} />
              </Stack>
              {mayRelease(post, props.data) ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={controls.release.isPending && controls.release.variables === post.id}
                  onClick={() => {
                    controls.release.mutate(post.id);
                  }}
                >
                  {t('room.holding.release')}
                </Button>
              ) : null}
            </Inline>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function Lead(props: { readonly projectId: string; readonly scope: RoomScope; readonly data: RoomData }) {
  const t = useCopy();
  const controls = useRoomControls(props.projectId, props.scope);
  const { data } = props;
  if (!data.canLead || data.agents.length === 0) {
    return data.lead === null ? null : (
      <Text size="sm" tone="muted">
        {t('room.lead.current', { name: data.lead.name })}
      </Text>
    );
  }
  return (
    <Select<string>
      id="room-lead"
      label={t('room.lead.label')}
      description={t('room.lead.help')}
      value={data.lead?.sessionId ?? NO_LEAD}
      onChange={(value) => {
        controls.lead.mutate(value === NO_LEAD ? null : value);
      }}
      options={[
        { value: NO_LEAD, label: t('room.lead.none') },
        ...data.agents.map((agent) => ({ value: agent.sessionId, label: t('room.agentOption', { name: agent.name }) })),
      ]}
    />
  );
}
