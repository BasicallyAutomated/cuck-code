/**
 * "From Claude Code": what a transfer held and what it wrote, with no AI (src/api/contract/claude-transfer.ts ›
 * ClaudeTransferApplied). Presentational; the Import choice, the project's Claude Code panel and the import report
 * all draw it.
 */
import type { ClaudeTransfer } from '../../../../api/contract/index.ts';
import { formatCount, formatDate, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Inline, Stack, Text } from '@cuckcode/ui';

export type TransferSummaryInput = Pick<ClaudeTransfer, 'applied' | 'counts' | 'exportedAt'> &
  Partial<Pick<ClaudeTransfer, 'source' | 'status' | 'secretScan' | 'warnings'>>;

type PluralKey =
  | 'memory'
  | 'memoryUnchanged'
  | 'memoryReview'
  | 'rules'
  | 'rulesRead'
  | 'plans'
  | 'handoffs'
  | 'transcripts'
  | 'knowledge'
  | 'redactions';

export function TransferSummary({ transfer }: { readonly transfer: TransferSummaryInput }) {
  const t = useCopy();
  const applied = transfer.applied;
  const ledger = applied?.ledger ?? transfer.counts.ledger;
  const many = (key: PluralKey, count: number) =>
    t(`code.claudeTransfer.summary.${key}.${pluralForm(count)}`, { count: formatCount(count) });
  const n = (count: number) => ({ count: formatCount(count) });
  return (
    <Stack gap="2">
      <Inline gap="2" wrap>
        {transfer.status === undefined ? null : (
          <Badge tone={transfer.status === 'done' ? 'success' : transfer.status === 'failed' ? 'danger' : 'warning'}>
            {t(`code.claudeTransfer.summary.status.${transfer.status}`)}
          </Badge>
        )}
        <Text size="sm" tone="muted">
          {t('code.claudeTransfer.summary.source', {
            path: transfer.source?.projectPath ?? '',
            when: formatDate(transfer.exportedAt),
          })}
        </Text>
      </Inline>
      <Inline gap="2" wrap>
        <Badge tone="success">{t('code.claudeTransfer.summary.ledgerDone', n(ledger.done))}</Badge>
        <Badge tone="warning">{t('code.claudeTransfer.summary.ledgerInProgress', n(ledger.inProgress))}</Badge>
        <Badge tone="neutral">{t('code.claudeTransfer.summary.ledgerOpen', n(ledger.open))}</Badge>
      </Inline>
      {applied === null ? null : (
        <Stack gap="1">
          <Inline gap="2" wrap>
            <Text size="sm">{many('memory', applied.memoryNotes.created + applied.memoryNotes.review)}</Text>
            {applied.memoryNotes.unchanged === 0 ? null : (
              <Text size="sm" tone="muted">
                {many('memoryUnchanged', applied.memoryNotes.unchanged)}
              </Text>
            )}
            {applied.memoryNotes.review === 0 ? null : (
              <Text size="sm" tone="warning">
                {many('memoryReview', applied.memoryNotes.review)}
              </Text>
            )}
          </Inline>
          <Inline gap="2" wrap>
            <Text size="sm">{many('rules', applied.rules.written)}</Text>
            <Text size="sm" tone="muted">
              {many('rulesRead', applied.rules.alreadyRead)}
            </Text>
          </Inline>
          <Text size="sm">{many('plans', applied.planDocuments)}</Text>
          <Text size="sm">{many('handoffs', applied.handoffs)}</Text>
          <Text size="sm">{many('transcripts', applied.transcripts.sessions)}</Text>
          {applied.knowledge === null ? null : (
            <Inline gap="2" wrap>
              <Text size="sm">{many('knowledge', applied.knowledge.documents)}</Text>
              {applied.knowledge.embedded ? (
                <Text size="sm" tone="muted">
                  {t('code.claudeTransfer.summary.embedded')}
                </Text>
              ) : null}
              {applied.knowledge.indexing === true ? (
                <Text size="sm" tone="muted">
                  {t('code.claudeTransfer.summary.knowledgeIndexing')}
                </Text>
              ) : null}
            </Inline>
          )}
          {transfer.secretScan === undefined || transfer.secretScan.redactions === 0 ? null : (
            <Text size="sm">{many('redactions', transfer.secretScan.redactions)}</Text>
          )}
        </Stack>
      )}
      {transfer.warnings === undefined || transfer.warnings.length === 0 ? null : (
        <Stack gap="1">
          <Text size="sm" weight="semibold">
            {t('code.claudeTransfer.summary.warnings')}
          </Text>
          {transfer.warnings.map((warning) => (
            <Text key={warning} size="sm" tone="warning">
              {warning}
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
