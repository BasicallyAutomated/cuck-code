/**
 * The transfer form's pick step (D11): every item the chosen bundle holds, one checkbox list per part, all checked.
 * What the person unchecks stays behind: the form takes it out of the bundle before sending (./bundle-pick.ts).
 */
import { Callout, CheckboxGroup, Text } from '@cuckcode/ui';
import type { ClaudeTransferItemKind } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { PICK_KINDS, type PickItem } from './bundle-pick.ts';

type GroupKey =
  | 'code.claudeTransfer.pick.groups.memory'
  | 'code.claudeTransfer.pick.groups.plan'
  | 'code.claudeTransfer.pick.groups.transcript'
  | 'code.claudeTransfer.pick.groups.workflowRun'
  | 'code.claudeTransfer.pick.groups.ledger'
  | 'code.claudeTransfer.pick.groups.inherited';
const GROUP_COPY: Readonly<Record<ClaudeTransferItemKind, GroupKey>> = {
  memory: 'code.claudeTransfer.pick.groups.memory',
  plan: 'code.claudeTransfer.pick.groups.plan',
  transcript: 'code.claudeTransfer.pick.groups.transcript',
  workflow_run: 'code.claudeTransfer.pick.groups.workflowRun',
  ledger: 'code.claudeTransfer.pick.groups.ledger',
  inherited_instructions: 'code.claudeTransfer.pick.groups.inherited',
};

export function TransferPick({
  state,
  items,
  picked,
  onChange,
}: {
  readonly state: 'reading' | 'failed' | 'ready';
  readonly items: readonly PickItem[];
  readonly picked: readonly string[];
  readonly onChange: (picked: readonly string[]) => void;
}) {
  const t = useCopy();
  if (state === 'reading')
    return (
      <Text size="sm" tone="muted">
        {t('code.claudeTransfer.pick.reading')}
      </Text>
    );
  if (state === 'failed')
    return (
      <Callout tone="danger" icon="warning" title={t('code.claudeTransfer.pick.failed')}>
        <Text size="sm">{t('code.claudeTransfer.pick.failedBody')}</Text>
      </Callout>
    );
  if (items.length === 0) return <Text size="sm">{t('code.claudeTransfer.pick.empty')}</Text>;
  const left = items.length - items.filter((item) => picked.includes(item.key)).length;
  const groups = PICK_KINDS.map((kind) => ({
    id: kind,
    title: t(GROUP_COPY[kind]),
    options: items
      .filter((item) => item.kind === kind)
      .map((item) => ({
        value: item.key,
        label:
          item.sourceSlug === null
            ? t('code.claudeTransfer.pick.item', { id: item.short })
            : t('code.claudeTransfer.pick.itemFrom', { id: item.short, folder: item.sourceSlug }),
        mono: true,
      })),
  })).filter((group) => group.options.length > 0);
  return (
    <>
      <CheckboxGroup
        id="claude-transfer-pick"
        label={t('code.claudeTransfer.pick.title')}
        description={t('code.claudeTransfer.pick.description')}
        groups={groups}
        value={picked}
        onChange={onChange}
        groupToggle
      />
      {left === 0 ? null : (
        <Text size="sm" tone="muted">
          {t(`code.claudeTransfer.pick.leftOut.${pluralForm(left)}`, { count: formatCount(left) })}
        </Text>
      )}
    </>
  );
}
