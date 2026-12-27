/**
 * `/init` reviewed before use (A2.26, § `/init` › "Reviewed before use"): pick a depth (and `--refresh`), run it in the
 * project's sandbox, then accept, edit or drop each proposed item (documents, project instructions, invariants,
 * tripwires) before anything is written. Proven commands and kept files are shown; an edited file is a conflict that
 * only applies as the person's edit. Used by the Knowledge tab and by the composer's `/init`.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeInitDepth, CodeInitItem, CodeInitProposal, CodeInitResult } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, Callout, Checkbox, Inline, SegmentedControl, Stack, Text, TextArea } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import {
  decisionsOf,
  defaultChoice,
  invariantRuleText,
  tripwireTriggerText,
  type InitChoice,
} from './knowledge-model.ts';

function Item({
  item,
  choice,
  edit,
  onChoice,
  onEdit,
}: {
  readonly item: CodeInitItem;
  readonly choice: InitChoice;
  readonly edit: string;
  readonly onChoice: (choice: InitChoice) => void;
  readonly onEdit: (text: string) => void;
}) {
  const t = useCopy();
  const editable = item.content !== null || item.tripwire !== null;
  return (
    <Stack gap="1">
      <Inline gap="2">
        <Text weight="semibold">{item.title}</Text>
        {item.action === 'create' ? null : (
          <Badge tone={item.action === 'conflict' ? 'warning' : 'neutral'}>
            {t(`code.knowledge.init.action.${item.action}`)}
          </Badge>
        )}
      </Inline>
      {item.path === null ? null : (
        <Text tone="muted" size="sm" mono>
          {item.path}
        </Text>
      )}
      {item.invariant === null ? null : <Text size="sm">{invariantRuleText(t, item.invariant.rule)}</Text>}
      {item.tripwire === null ? null : <Text size="sm">{tripwireTriggerText(item.tripwire.trigger)}</Text>}
      <SegmentedControl<InitChoice>
        label={t('code.knowledge.init.choice', { title: item.title })}
        value={choice}
        options={[
          { value: 'accept', label: t('code.knowledge.init.accept') },
          ...(editable ? [{ value: 'edit' as const, label: t('code.knowledge.init.editItem') }] : []),
          { value: 'drop', label: t('code.knowledge.init.drop') },
        ]}
        onChange={onChoice}
      />
      {choice === 'edit' ? (
        <TextArea
          label={t('code.knowledge.init.editLabel', { title: item.title })}
          value={edit}
          onChange={onEdit}
          rows={6}
          mono
        />
      ) : item.content === null ? null : (
        <Text size="sm" preserveLines truncate={6}>
          {item.content}
        </Text>
      )}
    </Stack>
  );
}

export function InitReview({ onApplied }: { readonly onApplied?: (result: CodeInitResult) => void }) {
  const t = useCopy();
  const { api } = useServices();
  const { project, refresh } = useWorkspace();
  const [depth, setDepth] = useState<CodeInitDepth>('standard');
  const [refreshOnly, setRefreshOnly] = useState(false);
  const [choices, setChoices] = useState<Readonly<Record<string, InitChoice>>>({});
  const [edits, setEdits] = useState<Readonly<Record<string, string>>>({});
  const propose = useMutation({
    mutationFn: () => api.proposeCodeInit(project.id, { depth, refresh: refreshOnly }),
    onSuccess: () => {
      setChoices({});
      setEdits({});
    },
  });
  const apply = useMutation({
    mutationFn: (proposal: CodeInitProposal) =>
      api.applyCodeInit(project.id, {
        proposalId: proposal.proposalId,
        decisions: decisionsOf(proposal.items, choices, edits),
      }),
    onSuccess: (result) => {
      refresh(result.written);
      onApplied?.(result);
    },
  });
  const proposal = propose.data;
  const error = propose.error ?? apply.error;
  return (
    <Stack gap="3">
      <SegmentedControl<CodeInitDepth>
        label={t('code.knowledge.init.depth')}
        value={depth}
        options={(['quick', 'standard', 'deep'] as const).map((value) => ({
          value,
          label: t(`code.knowledge.init.depths.${value}`),
        }))}
        onChange={setDepth}
      />
      <Checkbox label={t('code.knowledge.init.refresh')} checked={refreshOnly} onChange={setRefreshOnly} />
      <Button
        variant="primary"
        icon="play"
        loading={propose.isPending}
        onClick={() => {
          propose.mutate();
        }}
      >
        {t('code.knowledge.init.run')}
      </Button>
      {error === null ? null : <Text tone="danger">{toApiErrorBody(error).message}</Text>}
      {apply.data === undefined ? null : (
        <Callout tone="success" title={t('code.knowledge.init.appliedTitle')}>
          {t('code.knowledge.init.applied', {
            files: apply.data.written.length,
            rules: apply.data.invariants.length + apply.data.tripwires.length,
            skipped: apply.data.skipped.length,
          })}
        </Callout>
      )}
      {proposal === undefined || apply.data !== undefined ? null : (
        <Stack gap="3">
          {proposal.items.length === 0 ? <Text tone="muted">{t('code.knowledge.init.nothing')}</Text> : null}
          {proposal.items.map((item) => (
            <Item
              key={item.id}
              item={item}
              choice={choices[item.id] ?? defaultChoice(item)}
              edit={edits[item.id] ?? item.content ?? item.tripwire?.text ?? ''}
              onChoice={(choice) => {
                setChoices((current) => ({ ...current, [item.id]: choice }));
              }}
              onEdit={(text) => {
                setEdits((current) => ({ ...current, [item.id]: text }));
              }}
            />
          ))}
          {proposal.commands.map((command) => (
            <Text key={`${command.purpose}:${command.command}`} size="sm">
              {t(command.proven ? 'code.knowledge.init.proven' : 'code.knowledge.init.unproven', {
                command: command.command,
                note: command.note ?? '',
              })}
            </Text>
          ))}
          {proposal.keptFiles.length === 0 ? null : (
            <Text tone="muted" size="sm">
              {t('code.knowledge.init.kept', { files: proposal.keptFiles.join(', ') })}
            </Text>
          )}
          <Button
            variant="primary"
            disabled={proposal.items.length === 0}
            loading={apply.isPending}
            onClick={() => {
              apply.mutate(proposal);
            }}
          >
            {t('code.knowledge.init.apply')}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
