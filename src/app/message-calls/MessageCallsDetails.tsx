/**
 * The details of a reply's AI calls: a dialog with every call, grouped by what it did for the reply (the reply's own
 * calls by role, then each subagent's), one table per group whose header row names every column for a screen reader;
 * what the person picked and, when it differs, what it ran on and why; and a Copy button that puts the whole list on
 * the clipboard as text. Its four states through StateView (loading, an error with Retry, none, the list).
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { MessageCall, MessageCalls } from '../../api/contract/index.ts';
import { LOCALE, useCopy } from '../../copy/index.ts';
import {
  Callout,
  CopyButton,
  Dialog,
  Heading,
  Inline,
  Stack,
  StateView,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/async-state.ts';
import {
  callGroups,
  callsAsText,
  costWords,
  groupTitle,
  hopWords,
  latencyWords,
  modelWords,
  outcomeWords,
  type CallGroup,
} from './groups.ts';
import { messageCallsQuery, type MessageCallsSource } from './queries.ts';
import { formatCount } from '../shell/format.ts';

const clock = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'medium' });
const timeOf = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : clock.format(at);
};

function CallRow({ call, showRole }: { readonly call: MessageCall; readonly showRole: boolean }) {
  const t = useCopy();
  const hops = hopWords(t, call);
  return (
    <TableRow>
      {showRole ? <TableCell>{t(`messageCalls.details.role.${call.role}`)}</TableCell> : null}
      <TableCell header>
        <Stack gap="0">
          <Text size="sm">{modelWords(t, call)}</Text>
          {call.modelId === null ? null : (
            <Text size="xs" tone="muted" mono>
              {call.modelId}
            </Text>
          )}
          {call.attribution === 'approximate' ? (
            <Text size="xs" tone="warning">
              {t('messageCalls.details.approximateMark')}
            </Text>
          ) : null}
        </Stack>
      </TableCell>
      <TableCell>{call.accountLabel ?? t('messageCalls.details.noAccount')}</TableCell>
      <TableCell>
        <Stack gap="0">
          <Text size="sm" tone={call.outcome === 'ok' ? 'default' : call.outcome === 'fellBack' ? 'warning' : 'danger'}>
            {outcomeWords(t, call)}
          </Text>
          {call.reason === null ? null : (
            <Text size="xs" tone="muted">
              {t('messageCalls.details.reason', { reason: call.reason })}
            </Text>
          )}
          {hops.length > 1 || (hops.length === 1 && call.outcome !== 'ok')
            ? hops.map((words, index) => (
                <Text key={`${String(index)}:${words}`} size="xs" tone="muted">
                  {words}
                </Text>
              ))
            : null}
        </Stack>
      </TableCell>
      <TableCell align="end">
        <Stack gap="0">
          <Text size="sm">
            {t('messageCalls.details.tokens', {
              input: formatCount(call.inputTokens),
              output: formatCount(call.outputTokens),
            })}
          </Text>
          {call.cacheReadTokens === 0 && call.cacheWriteTokens === 0 ? null : (
            <Text size="xs" tone="muted">
              {t('messageCalls.details.cache', {
                read: formatCount(call.cacheReadTokens),
                write: formatCount(call.cacheWriteTokens),
              })}
            </Text>
          )}
        </Stack>
      </TableCell>
      <TableCell align="end">{costWords(t, call)}</TableCell>
      <TableCell align="end">{latencyWords(t, call)}</TableCell>
      <TableCell align="end">
        <Text as="time" size="sm" dateTime={call.at}>
          {timeOf(call.at)}
        </Text>
      </TableCell>
    </TableRow>
  );
}

function GroupTable({ group }: { readonly group: CallGroup }) {
  const t = useCopy();
  const title = groupTitle(t, group);
  const showRole = group.role === null;
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {title}
      </Heading>
      <Table label={t('messageCalls.details.tableLabel', { group: title })}>
        <TableHead>
          <TableRow>
            {showRole ? <TableCell header>{t('messageCalls.details.column.role')}</TableCell> : null}
            <TableCell header>{t('messageCalls.details.column.model')}</TableCell>
            <TableCell header>{t('messageCalls.details.column.account')}</TableCell>
            <TableCell header>{t('messageCalls.details.column.outcome')}</TableCell>
            <TableCell header align="end">
              {t('messageCalls.details.column.tokens')}
            </TableCell>
            <TableCell header align="end">
              {t('messageCalls.details.column.cost')}
            </TableCell>
            <TableCell header align="end">
              {t('messageCalls.details.column.latency')}
            </TableCell>
            <TableCell header align="end">
              {t('messageCalls.details.column.time')}
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {group.calls.map((call) => (
            <CallRow key={call.id} call={call} showRole={showRole} />
          ))}
        </TableBody>
      </Table>
    </Stack>
  );
}

/** The list itself (the dialog's populated state); exported for its tests. */
export function MessageCallsList({ calls }: { readonly calls: MessageCalls }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      <Inline gap="2" align="center" justify="between" wrap>
        <Stack gap="1">
          {calls.askedModelId === null ? null : (
            <Text size="sm">
              {calls.askedModelId === 'auto'
                ? t('messageCalls.details.askedAuto')
                : t('messageCalls.details.asked', { model: calls.askedModelName ?? calls.askedModelId })}
            </Text>
          )}
        </Stack>
        <CopyButton value={callsAsText(t, calls)} label={t('messageCalls.details.copy')} />
      </Inline>
      {calls.mismatch !== null && calls.generatedModelName !== null ? (
        <Callout tone="warning" icon="warning">
          {t('messageCalls.details.mismatch', {
            model: calls.generatedModelName,
            reason: calls.mismatch.reason ?? t('messageCalls.line.noReason'),
          })}
        </Callout>
      ) : null}
      {calls.running ? (
        <Callout tone="neutral" icon="info">
          {t('messageCalls.details.running')}
        </Callout>
      ) : null}
      {calls.approximate ? (
        <Callout tone="neutral" icon="info">
          {t('messageCalls.details.approximate')}
        </Callout>
      ) : null}
      {callGroups(calls).map((group) => (
        <GroupTable key={group.key} group={group} />
      ))}
    </Stack>
  );
}

export function MessageCallsDetails({
  source,
  live,
  open,
  onOpenChange,
}: {
  readonly source: MessageCallsSource;
  readonly live: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const calls = useQuery(messageCallsQuery(api, source, live));
  const { refetch } = calls;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('messageCalls.details.title')}
      description={t('messageCalls.details.description')}
      size="wide"
    >
      <StateView
        state={toAsyncState({ status: calls.status, data: calls.data, error: calls.error }, retry)}
        label={t('messageCalls.details.title')}
        isEmpty={(data: MessageCalls) => data.calls.length === 0 && !data.running}
        empty={{
          icon: 'info',
          title: t('messageCalls.details.empty.title'),
          description: t('messageCalls.details.empty.description'),
        }}
        errorTitle={t('messageCalls.details.errorTitle')}
      >
        {(data) => <MessageCallsList calls={data} />}
      </StateView>
    </Dialog>
  );
}
