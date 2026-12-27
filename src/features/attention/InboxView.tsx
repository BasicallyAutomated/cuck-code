/** The inbox's list: one row per item, with its kind, its urgency and what it opens; a batch of questions opens in place. */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { AttentionInbox, AttentionInboxItem } from '../../api/contract/index.ts';
import { formatDate, pluralForm } from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import { Badge, Button, Inline, ListRow, RowList, Stack, Text, type MetaItem } from '@cuckcode/ui';
import { BatchCard } from './BatchCard.tsx';
import { itemTarget } from './params.ts';
import { useAttentionActions } from './use-attention.ts';

export function InboxView({ inbox }: { readonly inbox: AttentionInbox }) {
  const { markRead } = useAttentionActions();
  const unread = inbox.badge.unread;
  const open = inbox.badge.open;
  return (
    <Stack gap="4">
      <Inline gap="3" wrap align="center">
        <Text tone="muted">
          {t(`attention.inbox.summary.${pluralForm(open)}`, { count: open })}
          {unread > 0 ? ` · ${t(`attention.inbox.summary.unread.${pluralForm(unread)}`, { count: unread })}` : ''}
        </Text>
        {unread > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            loading={markRead.isPending}
            onClick={() => {
              markRead.mutate({ all: true });
            }}
          >
            {t('attention.inbox.markAllRead')}
          </Button>
        ) : null}
      </Inline>
      <RowList label={t('attention.inbox.listLabel')}>
        {inbox.items.map((item) => (
          <ItemRow key={item.id} item={item} />
        ))}
      </RowList>
    </Stack>
  );
}

function ItemRow({ item }: { readonly item: AttentionInboxItem }) {
  const navigate = useNavigate();
  const { markRead, dismiss } = useAttentionActions();
  const [answering, setAnswering] = useState(false);
  const target = itemTarget(item);
  const isBatch = item.kind === 'question_batch' && item.partId !== null;
  const meta: MetaItem[] = [{ id: 'when', label: formatDate(item.createdAt) }];
  return (
    <>
      <ListRow
        title={item.title}
        meta={meta}
        badges={
          <>
            <Badge>{t(`attention.kinds.${item.kind}`)}</Badge>
            {item.urgency === 'high' ? <Badge tone="danger">{t('attention.inbox.urgent')}</Badge> : null}
            {item.read ? null : <Badge tone="accent">{t('attention.inbox.unread')}</Badge>}
          </>
        }
        trailing={
          <Inline gap="2" wrap>
            {isBatch ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setAnswering((on) => !on);
                  if (!item.read) markRead.mutate({ ids: [item.id] });
                }}
              >
                {answering ? t('attention.inbox.hideAnswers') : t('attention.inbox.answer')}
              </Button>
            ) : null}
            {target === null ? null : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (!item.read) markRead.mutate({ ids: [item.id] });
                  void navigate(target);
                }}
              >
                {t('attention.inbox.open')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              loading={dismiss.isPending}
              onClick={() => {
                dismiss.mutate(item.id);
              }}
            >
              {t('attention.inbox.dismiss')}
            </Button>
          </Inline>
        }
      />
      {answering && item.partId !== null ? (
        <li>
          <BatchCard batchId={item.partId} />
        </li>
      ) : null}
    </>
  );
}
