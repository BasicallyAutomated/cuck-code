/**
 * A chat's lane, as a card in its chat (above the composer): when the chat works in a lane of its own
 * (server/features/sessions/own-lane.ts: only when someone asked for one), its branch, where its merge back stands
 * (queued, checked, waiting and why, conflict, failed) and the ways out (2026-11-30: never a dead end): Merge
 * back while it has commits to give, Discard this lane (asked first, with what it means), and Hide this card (until
 * the lane's state changes, ./hidden-cards.ts). A lane that merges itself back says so. Once merged or discarded the
 * card is gone. It reads the same lanes list as the Lanes panel, again every few seconds while a merge back is under
 * way. Nothing for a chat that works in the project's folder.
 */
import { useQuery } from '@tanstack/react-query';
import { MAX_PAGE_LIMIT } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Callout, IconButton, Inline, Stack, Text, type Tone } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { useHiddenCard } from './hidden-cards.ts';
import { DiscardLaneButton, MergeBackButton, MergeBadge } from './merge.tsx';
import {
  MERGE_TONE,
  discardOffered,
  laneOfSession,
  laneOpen,
  mergeBackOffered,
  mergeUnderWay,
  useLanesKey,
  useMergeLine,
} from './merge-model.ts';

const CARD_TONE = (tone: Tone): Tone => (tone === 'accent' ? 'neutral' : tone);

export function LaneCard({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const { project, backend, switches } = useWorkspace();
  const mergeLine = useMergeLine();
  const offered = backend.kind === 'server' && switches.git;
  const lanes = useQuery({
    queryKey: useLanesKey(),
    queryFn: ({ signal }) => api.listCodeLanes(project.id, { limit: MAX_PAGE_LIMIT }, { signal }),
    enabled: offered,
    refetchInterval: (query) => {
      const lane = laneOfSession(query.state.data?.data ?? [], sessionId);
      return lane !== null && mergeUnderWay(lane) ? 4_000 : 15_000;
    },
  });
  const newest = lanes.data === undefined ? null : laneOfSession(lanes.data.data, sessionId);
  const lane = newest !== null && laneOpen(newest) ? newest : null;
  const card = useHiddenCard(lane);
  if (!offered || lane === null || card.hidden) return null;
  const working = lane.merge.state === 'working';
  return (
    <div role="status">
      <Callout tone={CARD_TONE(MERGE_TONE[lane.merge.state])} icon="branch" title={t('code.lanes.merge.card.title')}>
        <Stack gap="1">
          <Inline gap="2" align="center" wrap>
            <Text mono size="sm" truncate>
              {t('code.lanes.merge.card.branch', { branch: lane.branch, base: lane.base })}
            </Text>
            <MergeBadge lane={lane} />
            <IconButton
              icon="close"
              size="sm"
              variant="ghost"
              label={t('code.lanes.merge.card.hide')}
              onClick={card.hide}
            />
          </Inline>
          <Text size="sm">
            {working && lane.mergesItself
              ? lane.ahead === 0
                ? t('code.lanes.merge.card.nothingYet')
                : t('code.lanes.merge.card.selfMerging')
              : mergeLine(lane)}
          </Text>
          <Inline gap="2" wrap>
            {mergeBackOffered(lane) ? <MergeBackButton lane={lane} /> : null}
            {discardOffered(lane) ? <DiscardLaneButton lane={lane} /> : null}
          </Inline>
        </Stack>
      </Callout>
    </div>
  );
}
