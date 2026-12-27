/**
 * The Embedder's and Reranker's row in Lab › Models › Chains by job: which model knowledge and memory really call,
 * where it comes from (picked here, or the server's settings), who pays for it, and, while the embedder changes, how
 * far the re-embed is. A picked model that cannot run says so: it is never swapped for another.
 */
import type { CatalogueModel, ModelChainInUse, ModelRole } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Callout, Inline, ProgressBar, Stack, Text } from '@cuckcode/ui';

export function InUseLine({
  role,
  inUse,
  models,
  onReindex,
  reindexing = false,
}: {
  readonly role: Extract<ModelRole, 'embedder' | 'reranker'>;
  readonly inUse: ModelChainInUse;
  readonly models: readonly CatalogueModel[];
  /** Re-index everything, offered while a changed Embedder keeps the vectors made before it. */
  readonly onReindex?: () => void;
  readonly reindexing?: boolean;
}) {
  const t = useCopy();
  const name = models.find((model) => model.id === inUse.modelId)?.displayName ?? inUse.model ?? inUse.modelId ?? '';
  if (inUse.state === 'none')
    return (
      <Text size="sm" tone="warning">
        {t('aiAccounts.models.inUse.none')}
      </Text>
    );
  if (inUse.state === 'off')
    return (
      <Text size="sm" tone="muted">
        {t('aiAccounts.models.inUse.state.off')}
      </Text>
    );
  const model = inUse.host === null ? name : t('aiAccounts.models.inUse.where', { model: name, host: inUse.host });
  const details = [
    inUse.dimensions === null ? null : t('aiAccounts.models.inUse.dimensions', { count: inUse.dimensions }),
    inUse.state !== 'ready'
      ? null
      : inUse.accountLabel === null
        ? t('aiAccounts.models.inUse.free')
        : t('aiAccounts.models.inUse.paidBy', { account: inUse.accountLabel }),
  ].filter((part) => part !== null);
  return (
    <Stack gap="2">
      <Text size="sm">{t('aiAccounts.models.inUse.model', { model })}</Text>
      {details.length === 0 ? null : (
        <Inline gap="3" wrap>
          {details.map((detail) => (
            <Text key={detail} size="sm" tone="muted">
              {detail}
            </Text>
          ))}
        </Inline>
      )}
      {inUse.state === 'ready' ? null : (
        <Text size="sm" tone="warning">
          {t(`aiAccounts.models.inUse.state.${inUse.state}`, { model: name })}
        </Text>
      )}
      <Text size="sm" tone="muted">
        {t(`aiAccounts.models.oneModel.${role}`)}
      </Text>
      {inUse.kept === null ? null : (
        <Callout tone="accent" title={t('aiAccounts.models.inUse.kept.title')}>
          <Stack gap="2">
            <Text size="sm">{t('aiAccounts.models.inUse.kept.body', { old: inUse.kept.vectorsOf })}</Text>
            {onReindex === undefined ? null : (
              <Inline>
                <Button size="sm" variant="secondary" icon="regenerate" loading={reindexing} onClick={onReindex}>
                  {t('aiAccounts.models.inUse.kept.reindex')}
                </Button>
              </Inline>
            )}
          </Stack>
        </Callout>
      )}
      {inUse.reembed === null ? null : (
        <ProgressBar
          label={t('aiAccounts.models.inUse.reembedLabel')}
          size="sm"
          value={inUse.reembed.done}
          max={Math.max(1, inUse.reembed.total)}
          valueText={t('aiAccounts.models.inUse.reembed', {
            done: inUse.reembed.done,
            total: inUse.reembed.total,
            old: inUse.reembed.replacing,
          })}
        />
      )}
    </Stack>
  );
}
