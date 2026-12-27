/**
 * The project's harnesses (A4g.4): each kind of work's setup (tiers, mode and its ceiling, loop policy, budget), one
 * row per version, and an agent's proposals waiting for a person, who accepts or rejects each (a rejection says why).
 * Shown inside the Workflows tab (a lazy chunk), so it adds no tab of its own.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeHarness } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
  type Tone,
} from '@cuckcode/ui';
import { harnessesKey } from './keys.ts';

const STATUS_TONE: Record<CodeHarness['status'], Tone> = {
  active: 'success',
  proposed: 'accent',
  rejected: 'neutral',
  superseded: 'neutral',
};

function useSummary(harness: CodeHarness): string {
  const t = useCopy();
  const { spec } = harness;
  const limit = (value: number | null) => (value === null ? t('code.harnesses.unlimited') : String(value));
  return [
    t('code.harnesses.tiers', { tiers: spec.tiers.allowed.map((tier) => t(`code.workflows.tier.${tier}`)).join(', ') }),
    t('code.harnesses.mode', {
      mode: t(`code.harnesses.modes.${spec.mode.default}`),
      max: t(`code.harnesses.modes.${spec.mode.max}`),
    }),
    t('code.harnesses.loop', { rounds: spec.loop.maxRounds }),
    t('code.harnesses.budget', { steps: limit(spec.budget.maxAgentSteps), frontier: spec.budget.maxFrontierSteps }),
  ].join(' · ');
}

function Decide({ projectId, harness }: { readonly projectId: string; readonly harness: CodeHarness }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (accept: boolean) => api.decideCodeHarness(projectId, harness.id, { accept, note }),
    onSuccess: (decided) => {
      void client.invalidateQueries({ queryKey: harnessesKey(projectId) });
      toast.show({
        title: decided.status === 'active' ? t('code.harnesses.accepted') : t('code.harnesses.rejected'),
        tone: 'success',
      });
    },
    onError: (error) => {
      toast.show({
        title: t('code.harnesses.decideFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return (
    <Stack gap="2">
      <TextField
        id={`code-harness-note-${harness.id}`}
        label={t('code.harnesses.decisionNote')}
        value={note}
        onChange={setNote}
      />
      <Inline gap="2">
        <Button
          variant="primary"
          loading={decide.isPending}
          onClick={() => {
            decide.mutate(true);
          }}
        >
          {t('code.harnesses.accept')}
        </Button>
        <Button
          variant="secondary"
          disabled={note.trim() === ''}
          loading={decide.isPending}
          onClick={() => {
            decide.mutate(false);
          }}
        >
          {t('code.harnesses.reject')}
        </Button>
      </Inline>
    </Stack>
  );
}

function HarnessRow({ harness }: { readonly harness: CodeHarness }) {
  const t = useCopy();
  const summary = useSummary(harness);
  return (
    <ListRow
      title={harness.name}
      titleMono
      description={summary}
      badges={<Badge tone={STATUS_TONE[harness.status]}>{t(`code.harnesses.status.${harness.status}`)}</Badge>}
      meta={[
        { id: 'version', label: t('code.harnesses.version', { version: harness.version }) },
        { id: 'note', label: t('code.workflows.data', { value: harness.note }) },
        ...(harness.proposedByAgent ? [{ id: 'agent', label: t('code.harnesses.byAgent') }] : []),
        { id: 'at', label: t('code.workflows.savedAt'), time: harness.createdAt },
      ]}
    />
  );
}

export function HarnessesSection({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const list = useQuery({
    queryKey: harnessesKey(projectId),
    queryFn: ({ signal }) => api.listCodeHarnesses(projectId, { signal }),
  });
  const { refetch } = list;
  return (
    <SettingsSection id="code-harnesses" title={t('code.harnesses.title')}>
      <Stack gap="2">
        <Text tone="muted">{t('code.harnesses.help')}</Text>
        <StateView
          state={toAsyncState({ status: list.status, data: list.data, error: list.error }, () => {
            void refetch();
          })}
          label={t('code.harnesses.listLabel')}
          isEmpty={(data) => data.harnesses.length === 0}
          empty={{ icon: 'routeTasks', title: t('code.harnesses.empty'), description: t('code.harnesses.emptyHelp') }}
          errorTitle={t('code.harnesses.error')}
        >
          {(data) => (
            <Stack gap="3">
              <RowList label={t('code.harnesses.listLabel')}>
                {data.harnesses
                  .filter((harness) => harness.status !== 'superseded')
                  .map((harness) => (
                    <HarnessRow key={harness.id} harness={harness} />
                  ))}
              </RowList>
              {data.canWork
                ? data.harnesses
                    .filter((harness) => harness.status === 'proposed')
                    .map((harness) => (
                      <SettingsSection
                        key={harness.id}
                        id={`code-harness-decide-${harness.id}`}
                        title={t('code.harnesses.decideTitle', { name: harness.name, version: harness.version })}
                      >
                        <Decide projectId={projectId} harness={harness} />
                      </SettingsSection>
                    ))
                : null}
            </Stack>
          )}
        </StateView>
      </Stack>
    </SettingsSection>
  );
}
