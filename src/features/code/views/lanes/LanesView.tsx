/**
 * The lanes view (A2.21; DESIGN § Lanes › The lanes view): a side-bar panel of the Code tab listing the project's
 * lanes, each with its branch and who is on it, commits ahead of and behind its base (read from git on the hub, over
 * `GET /v1/code/projects/:projectId/lanes`), its last test state, overlaps with other lanes, where its merge back
 * stands (working, queued, checking, waiting and why, conflict, failed, merged) and the Merge back action (./merge.tsx).
 * Server projects only: a local folder has no lanes service. Registered by ./panel.ts.
 */
import { useQuery } from '@tanstack/react-query';
import {
  MAX_PAGE_LIMIT,
  type LaneStatus,
  type LaneSummary,
  type TestJobStatus,
} from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useServices } from '../../../../app/services.ts';
import { Badge, EmptyState, ErrorState, Inline, ScrollArea, Skeleton, Stack, Text, type Tone } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { DiscardLaneButton, MergeBackButton, MergeBadge } from './merge.tsx';
import { discardOffered, mergeBackOffered, mergeUnderWay, useLanesKey, useMergeLine } from './merge-model.ts';

const STATUS_TONE: Readonly<Record<LaneStatus, Tone>> = {
  active: 'accent',
  testing: 'neutral',
  waiting: 'warning',
  ready: 'success',
  merging: 'neutral',
  merged: 'success',
  abandoned: 'neutral',
};

const TEST_TONE: Readonly<Record<TestJobStatus, Tone>> = {
  queued: 'neutral',
  running: 'neutral',
  passed: 'success',
  failed: 'danger',
  error: 'danger',
  cancelled: 'neutral',
};

function LaneRow({ lane }: { readonly lane: LaneSummary }) {
  const t = useCopy();
  const mergeLine = useMergeLine();
  return (
    <Stack gap="1" as="li">
      <Inline gap="2" align="center" wrap>
        <Text weight="semibold">{lane.title}</Text>
        <Badge tone={STATUS_TONE[lane.status]}>{t(`code.lanes.status.${lane.status}`)}</Badge>
      </Inline>
      <Text mono size="sm" tone="muted" truncate>
        {lane.branch}
      </Text>
      <Text size="sm">
        {lane.ahead === null || lane.behind === null
          ? t('code.lanes.unknownCounts')
          : t('code.lanes.aheadBehind', { ahead: lane.ahead, behind: lane.behind, base: lane.base })}
      </Text>
      <Text size="sm" tone="muted">
        {lane.workers.length === 0
          ? t('code.lanes.nobody')
          : t('code.lanes.workers', { names: lane.workers.map((worker) => worker.name).join(', ') })}
      </Text>
      <Inline gap="2" wrap>
        {lane.testState === null ? (
          <Badge>{t('code.lanes.tests.none')}</Badge>
        ) : (
          <Badge tone={TEST_TONE[lane.testState]}>{t(`code.lanes.tests.${lane.testState}`)}</Badge>
        )}
        <MergeBadge lane={lane} />
      </Inline>
      <Text size="sm" tone={lane.merge.state === 'conflict' || lane.merge.state === 'failed' ? 'danger' : 'muted'}>
        {mergeLine(lane)}
      </Text>
      {mergeBackOffered(lane) || discardOffered(lane) ? (
        <Inline gap="2" wrap>
          {mergeBackOffered(lane) ? <MergeBackButton lane={lane} /> : null}
          {discardOffered(lane) ? <DiscardLaneButton lane={lane} /> : null}
        </Inline>
      ) : null}
      {lane.overlaps.map((overlap) => (
        <Text key={overlap.laneId} size="sm" tone="warning">
          {t('code.lanes.overlap', { title: overlap.title, paths: overlap.paths.join(', ') })}
        </Text>
      ))}
    </Stack>
  );
}

export function LanesView() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const lanes = useQuery({
    queryKey: useLanesKey(),
    queryFn: ({ signal }) => api.listCodeLanes(project.id, { limit: MAX_PAGE_LIMIT }, { signal }),
    // While a merge back is under way (queued, checked, waiting), its state is read again every few seconds.
    refetchInterval: (query) => (query.state.data?.data.some(mergeUnderWay) === true ? 4_000 : false),
  });
  if (lanes.status === 'pending') return <Skeleton lines={4} />;
  if (lanes.status === 'error') {
    return (
      <ErrorState
        compact
        title={t('code.lanes.errorTitle')}
        error={toApiErrorBody(lanes.error)}
        onRetry={() => void lanes.refetch()}
      />
    );
  }
  if (lanes.data.data.length === 0) {
    return (
      <EmptyState icon="branch" title={t('code.lanes.empty.title')} description={t('code.lanes.empty.description')} />
    );
  }
  return (
    <ScrollArea label={t('code.lanes.label')} focusable>
      <Stack gap="4" as="ul" padding="2">
        {lanes.data.data.map((lane) => (
          <LaneRow key={lane.id} lane={lane} />
        ))}
      </Stack>
    </ScrollArea>
  );
}
