/**
 * A session's hub card (hub API 2.3, src/api/contract/hub-cards.ts), drawn in the Code tab and the phone's timeline:
 *
 *  - "Change in AutoHUB: <title> — <org>" with the hub's preview, Approve / Reject and "Open in AutoHUB";
 *  - "Publish to AutoHUB Front Pages: <title> (<n> files, <size>)" with Publish / Discard (a republish says which
 *    version it replaces).
 *
 * The part in the transcript is what the session saw when it was made; the card reads itself again (`getHubCard`)
 * while it is open, so a decision made at the hub (its inbox, its approve page) shows here too. The presses go to the
 * person-only endpoints with the hash the card shows: what the person approves is exactly this preview, this build.
 * The hub's words (title, preview, result) are data: drawn as text, never as markup.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HubApprovalPart, HubCard as HubCardData, HubPublishPart } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Callout,
  formatBytes,
  PartCard,
  Stack,
  Text,
  useToast,
  type ActionSpec,
  type StatusSpec,
  type Tone,
} from '@cuckcode/ui';

const OPEN: readonly string[] = ['waiting', 'deciding', 'staged', 'publishing'];
const cardKey = (id: string) => ['code', 'hub-card', id] as const;
/** How often an open card asks where it stands (a press at the hub shows here within this). */
const REFRESH_MS = 5_000;

type Translate = ReturnType<typeof useCopy>;

function statusOf(card: HubCardData, t: Translate): StatusSpec {
  const label = t(
    card.type === 'hub_approval' && card.status === 'approved' && card.ok === false
      ? 'code.agent.hubCards.status.approvedFailed'
      : `code.agent.hubCards.status.${card.status}`,
  );
  const tone: Tone =
    card.status === 'waiting' || card.status === 'staged'
      ? 'warning'
      : card.status === 'approved' || card.status === 'published'
        ? card.type === 'hub_approval' && card.ok === false
          ? 'danger'
          : 'success'
        : card.status === 'failed'
          ? 'danger'
          : card.status === 'deciding' || card.status === 'publishing'
            ? 'accent'
            : 'neutral';
  return card.status === 'deciding' || card.status === 'publishing' ? { tone, label, progress: null } : { tone, label };
}

export function HubCard({ part }: { readonly part: HubCardData }) {
  const t = useCopy();
  const { api, platform } = useServices();
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: cardKey(part.id),
    queryFn: ({ signal }) => api.getHubCard(part.id, { signal }),
    initialData: part,
    refetchInterval: (current) => (OPEN.includes(current.state.data?.status ?? '') ? REFRESH_MS : false),
  });
  const card = query.data;
  const decide = useMutation({
    mutationFn: async (decision: 'yes' | 'no'): Promise<HubCardData> =>
      card.type === 'hub_approval'
        ? api.decideHubApproval(card.approvalId, {
            decision: decision === 'yes' ? 'approved' : 'rejected',
            previewHash: card.previewHash,
          })
        : api.decideHubPublish(card.publishId, {
            decision: decision === 'yes' ? 'publish' : 'discard',
            zipSha256: card.zipSha256,
          }),
    onSuccess: (next) => {
      client.setQueryData(cardKey(part.id), next);
    },
    // A press that fails says so (2026-11-26: Publish inside AutoHUB answered 404 and the card just sat there).
    onError: (error) => {
      toast.show({
        tone: 'danger',
        title: t('code.agent.hubCards.decideFailed', { reason: toApiErrorBody(error).message }),
      });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: cardKey(part.id) });
    },
  });
  const waiting = card.status === 'waiting' || card.status === 'staged';
  const open = (url: string): void => {
    void platform.openExternal(url);
  };
  const actions: ActionSpec[] = [];
  if (waiting) {
    const approval = card.type === 'hub_approval';
    actions.push(
      {
        id: 'yes',
        label: t(approval ? 'code.agent.hubCards.approve' : 'code.agent.hubCards.publish'),
        variant: 'primary',
        loading: decide.isPending && decide.variables === 'yes',
        disabled: decide.isPending,
        onSelect: () => {
          decide.mutate('yes');
        },
      },
      {
        id: 'no',
        label: t(approval ? 'code.agent.hubCards.reject' : 'code.agent.hubCards.discard'),
        variant: 'secondary',
        loading: decide.isPending && decide.variables === 'no',
        disabled: decide.isPending,
        onSelect: () => {
          decide.mutate('no');
        },
      },
    );
  }
  if (card.type === 'hub_approval' && card.approveUrl !== '')
    actions.push({
      id: 'hub',
      label: t('code.agent.hubCards.openInHub'),
      icon: 'externalLink',
      variant: 'ghost',
      onSelect: () => {
        open(card.approveUrl);
      },
    });
  if (card.type === 'hub_publish' && card.url !== null) {
    const url = card.url;
    actions.push({
      id: 'page',
      label: t('code.agent.hubCards.openPage'),
      icon: 'externalLink',
      variant: 'ghost',
      onSelect: () => {
        open(url);
      },
    });
  }
  return (
    <PartCard
      icon={card.type === 'hub_approval' ? 'routeApprovals' : 'upload'}
      kind={t(card.type === 'hub_approval' ? 'code.agent.hubCards.approvalKind' : 'code.agent.hubCards.publishKind')}
      subject={`${card.title} — ${card.organization.name}`}
      status={statusOf(card, t)}
      meta={metaOf(card, t)}
      emphasis={waiting ? 'attention' : 'default'}
      {...(actions.length === 0 ? {} : { actions, actionsLabel: t('code.agent.hubCards.actions') })}
    >
      {card.type === 'hub_approval' ? <ApprovalBody card={card} t={t} /> : <PublishBody card={card} t={t} />}
      {decide.error === null ? null : (
        <div role="alert">
          <Callout tone="danger">
            {toApiErrorBody(decide.error).code === 'forbidden'
              ? t('code.agent.hubCards.pressElsewhere')
              : decide.error.message}
          </Callout>
        </div>
      )}
    </PartCard>
  );
}

function metaOf(card: HubCardData, t: Translate) {
  const meta: { id: string; label: string; time?: string; mono?: boolean }[] = [{ id: 'hub', label: card.hubName }];
  if (card.type === 'hub_publish') {
    meta.push({
      id: 'size',
      label: t('code.agent.hubCards.files', { count: card.files, size: formatBytes(card.zipBytes) }),
    });
    if (card.replaces !== null)
      meta.push({ id: 'replaces', label: t('code.agent.hubCards.replaces', { version: card.replaces.version }) });
  }
  if (card.status === 'waiting' || card.status === 'staged')
    meta.push({ id: 'expires', label: t('code.agent.hubCards.expires', { time: '' }), time: card.expiresAt });
  if (card.decidedVia !== null) meta.push({ id: 'via', label: t(`code.agent.hubCards.via.${card.decidedVia}`) });
  return meta;
}

function ApprovalBody({ card, t }: { readonly card: HubApprovalPart; readonly t: Translate }) {
  return (
    <Stack gap="2">
      <Text size="sm" weight="semibold">
        {t('code.agent.hubCards.preview')}
      </Text>
      <Text as="p" size="sm" preserveLines>
        {card.previewText}
      </Text>
      {card.status === 'waiting' ? (
        <Text size="sm" tone="muted">
          {t('code.agent.hubCards.nothingYet')}
        </Text>
      ) : null}
      {card.resultText === null ? null : (
        <Text as="p" size="sm" preserveLines>
          {`${t('code.agent.hubCards.result')}: ${card.resultText}`}
        </Text>
      )}
    </Stack>
  );
}

function PublishBody({ card, t }: { readonly card: HubPublishPart; readonly t: Translate }) {
  return (
    <Stack gap="2">
      {card.status === 'staged' ? (
        <Text size="sm" tone="muted">
          {t('code.agent.hubCards.notLiveYet')}
        </Text>
      ) : null}
      {card.reason === null ? null : (
        <Text as="p" size="sm" tone={card.status === 'failed' ? 'danger' : 'warning'}>
          {`${t('code.agent.hubCards.reason')}: ${card.reason}`}
        </Text>
      )}
    </Stack>
  );
}
