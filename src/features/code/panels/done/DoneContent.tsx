/**
 * The Done panel's content (A2b.3, A2b.4): the project's definition of done (its checks, which are required, whether
 * mutation testing runs), `/init`'s draft waiting to be accepted, and the verifier's latest verdicts (why a task came
 * back: a failing check, a test that proves nothing). Presentational: ./DoneView.tsx fetches and saves. Four states
 * through StateView.
 */
import { useState } from 'react';
import type { CodeDoneView, DoneCheck, DoneDefinition, VerifierVerdict } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Inline,
  ListRow,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Switch,
  Text,
  type AsyncState,
} from '@cuckcode/ui';

export interface DoneEdit {
  readonly required: readonly string[];
  readonly mutationEnabled: boolean;
}

export interface DoneContentProps {
  readonly state: AsyncState<CodeDoneView>;
  readonly saving: boolean;
  readonly onSave: (definition: DoneDefinition, edit: DoneEdit) => void;
  readonly onAccept: () => void;
  readonly onDrop: () => void;
}

const commandOf = (check: DoneCheck): string =>
  check.kind === 'preview'
    ? `${check.path} → ${String(check.expectStatus)}`
    : check.kind === 'invariants'
      ? check.invariantIds.join(', ')
      : (check.command ?? '');

function Checks({
  definition,
  canEdit,
  saving,
  onSave,
}: {
  readonly definition: DoneDefinition;
  readonly canEdit: boolean;
  readonly saving: boolean;
  readonly onSave: DoneContentProps['onSave'];
}) {
  const t = useCopy();
  const [required, setRequired] = useState<readonly string[]>(definition.required);
  const [mutation, setMutation] = useState(definition.mutation.enabled);
  const changed =
    mutation !== definition.mutation.enabled ||
    required.length !== definition.required.length ||
    required.some((id) => !definition.required.includes(id));
  return (
    <SettingsSection
      id="code-done-checks"
      title={t('code.done.checksTitle', { version: definition.version })}
      description={t(`code.done.source.${definition.source}`)}
    >
      <Stack gap="3">
        <RowList
          label={t('code.done.checksTitle', { version: definition.version })}
          isEmpty={definition.checks.length === 0}
        >
          {definition.checks.map((check) => (
            <ListRow
              key={check.id}
              title={commandOf(check) === '' ? check.id : commandOf(check)}
              titleMono
              badges={<Badge tone="neutral">{t(`code.done.kind.${check.kind}`)}</Badge>}
              trailing={
                <Checkbox
                  id={`code-done-required-${check.id}`}
                  label={t('code.done.required')}
                  checked={required.includes(check.id)}
                  disabled={!canEdit}
                  onChange={(on) => {
                    setRequired(on ? [...required, check.id] : required.filter((id) => id !== check.id));
                  }}
                />
              }
            />
          ))}
        </RowList>
        <Switch
          id="code-done-mutation"
          label={t('code.done.mutation')}
          description={t('code.done.mutationHelp', { count: formatCount(definition.mutation.maxMutants) })}
          checked={mutation}
          disabled={!canEdit}
          onChange={setMutation}
        />
        {canEdit ? (
          <div>
            <Button
              variant="secondary"
              disabled={!changed}
              loading={saving}
              onClick={() => {
                onSave(definition, { required, mutationEnabled: mutation });
              }}
            >
              {t('code.done.save')}
            </Button>
          </div>
        ) : (
          <Text tone="muted">{t('code.done.readOnly')}</Text>
        )}
      </Stack>
    </SettingsSection>
  );
}

function Verdict({ verdict }: { readonly verdict: VerifierVerdict }) {
  const t = useCopy();
  const failed = verdict.results.filter((result) => result.outcome !== 'passed');
  const mutation = verdict.mutation;
  return (
    <ListRow
      title={verdict.taskId}
      titleMono
      badges={
        <Badge tone={verdict.agrees ? 'success' : 'warning'}>
          {t(verdict.agrees ? 'code.done.agrees' : 'code.done.returned')}
        </Badge>
      }
      description={[
        ...failed.map((result) => `${result.checkId}: ${result.detail ?? result.outcome}`),
        ...(mutation?.skipped !== null
          ? []
          : [
              t(`code.done.mutants.${pluralForm(mutation.planted)}`, {
                count: formatCount(mutation.planted),
                caught: formatCount(mutation.caught),
              }),
            ]),
        ...(mutation?.provesNothing ?? []).map((test) => t('code.done.provesNothing', { test })),
      ].join(' · ')}
      meta={[{ id: 'at', label: t('code.done.checkedAt'), time: verdict.at }]}
    />
  );
}

function Content({ view, ...actions }: Omit<DoneContentProps, 'state'> & { readonly view: CodeDoneView }) {
  const t = useCopy();
  const proposal = view.proposal;
  return (
    <ScrollArea label={t('code.done.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.done.intro')}</Text>
        {view.definition === null ? (
          <Callout tone="neutral" title={t('code.done.noneTitle')}>
            {t('code.done.noneHelp')}
          </Callout>
        ) : (
          <Checks definition={view.definition} canEdit={view.canEdit} saving={actions.saving} onSave={actions.onSave} />
        )}
        {proposal === null ? null : (
          <SettingsSection
            id="code-done-proposal"
            title={t('code.done.proposalTitle')}
            description={t('code.done.proposalHelp')}
          >
            <Stack gap="3">
              <RowList label={t('code.done.proposalTitle')}>
                {proposal.definition.checks.map((check) => (
                  <ListRow
                    key={check.id}
                    title={commandOf(check)}
                    titleMono
                    badges={<Badge tone="neutral">{t(`code.done.kind.${check.kind}`)}</Badge>}
                  />
                ))}
              </RowList>
              {proposal.unproven.map((item) => (
                <Text key={item.command} tone="muted">
                  {t('code.done.unproven', { command: item.command, note: item.note })}
                </Text>
              ))}
              {view.canEdit ? (
                <Inline gap="2" wrap>
                  <Button variant="primary" onClick={actions.onAccept}>
                    {t('code.done.accept')}
                  </Button>
                  <Button variant="ghost" onClick={actions.onDrop}>
                    {t('code.done.drop')}
                  </Button>
                </Inline>
              ) : null}
            </Stack>
          </SettingsSection>
        )}
        <SettingsSection id="code-done-verdicts" title={t('code.done.verdictsTitle')}>
          <RowList
            label={t('code.done.verdictsTitle')}
            isEmpty={view.verdicts.length === 0}
            empty={t('code.done.noVerdicts')}
          >
            {view.verdicts.map((verdict) => (
              <Verdict key={`${verdict.taskId}:${verdict.at}`} verdict={verdict} />
            ))}
          </RowList>
        </SettingsSection>
      </Stack>
    </ScrollArea>
  );
}

export function DoneContent({ state, ...actions }: DoneContentProps) {
  const t = useCopy();
  return (
    <StateView<CodeDoneView>
      state={state}
      label={t('code.done.label')}
      errorTitle={t('code.done.unavailable')}
      isEmpty={(view) => view.definition === null && view.proposal === null && view.verdicts.length === 0}
      empty={{ illustration: 'empty', title: t('code.done.emptyTitle'), description: t('code.done.emptyHelp') }}
    >
      {(view) => <Content view={view} {...actions} />}
    </StateView>
  );
}
