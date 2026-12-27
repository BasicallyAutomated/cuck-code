/** Forks and replays (A5.13): fork from any step, and replay a failed run with another model from its recording. */
import { useState } from 'react';
import {
  Badge,
  Button,
  ListRow,
  RowList,
  Select,
  SegmentedControl,
  SettingsSection,
  Stack,
  StateView,
  Text,
  useToast,
} from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import { useLoaded } from './useLoaded.ts';
import { useWorkTogether, type ForksView, type ReplayView } from './source.ts';

export function ForksSection({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const source = useWorkTogether();
  const [state, reload] = useLoaded(['forks', sessionId], () => source.forks(sessionId));
  return (
    <SettingsSection id="code-forks" title={t('code.forks.label')} description={t('code.forks.intro')}>
      <StateView
        state={state}
        label={t('code.forks.label')}
        errorTitle={t('code.forks.errorTitle')}
        loading={<Text tone="muted">{t('code.forks.loading')}</Text>}
        isEmpty={(data) => data.steps.length === 0 && data.forks.length === 0 && data.replays.length === 0}
        empty={{ icon: 'agent', title: t('code.forks.emptyTitle'), description: t('code.forks.emptyDescription') }}
      >
        {(data) => <Forks data={data} sessionId={sessionId} onChanged={reload} />}
      </StateView>
    </SettingsSection>
  );
}

function Forks({
  data,
  sessionId,
  onChanged,
}: {
  readonly data: ForksView;
  readonly sessionId: string;
  readonly onChanged: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const source = useWorkTogether();
  const [model, setModel] = useState(data.models[0]?.id ?? '');
  const [onUnmatched, setOnUnmatched] = useState<'gap' | 'stop'>('gap');
  const [replayed, setReplayed] = useState<ReplayView | null>(null);
  const reason = (key: string): string => t(`code.forks.refusal.${key}` as 'code.forks.refusal.no_step');
  return (
    <Stack gap="4">
      <Stack gap="2">
        <Text weight="semibold">{t('code.forks.stepsTitle')}</Text>
        <RowList label={t('code.forks.stepsTitle')} isEmpty={data.steps.length === 0}>
          {data.steps.map((step) => (
            <ListRow
              key={`${step.turnId}:${String(step.stepIndex)}`}
              title={t('code.forks.step', { index: step.stepIndex, tool: step.tool })}
              titleMono
              description={step.turnLabel}
              badges={
                step.effect === null ? undefined : <Badge tone="warning">{t(`code.forks.effect.${step.effect}`)}</Badge>
              }
              trailing={
                <Button
                  variant="secondary"
                  aria-label={t('code.forks.forkLabel', { index: step.stepIndex, turn: step.turnLabel })}
                  onClick={() => {
                    void source.fork(sessionId, step.turnId, step.stepIndex).then((result) => {
                      if (result.ok)
                        toast.show({ title: t('code.forks.forked', { title: result.title }), tone: 'success' });
                      else
                        toast.show({
                          title: t('code.forks.forkFailed', { reason: reason(result.reason) }),
                          tone: 'danger',
                        });
                      onChanged();
                    });
                  }}
                >
                  {t('code.forks.forkHere')}
                </Button>
              }
            />
          ))}
        </RowList>
      </Stack>
      <Stack gap="2">
        <Text weight="semibold">{t('code.forks.forksTitle')}</Text>
        <RowList label={t('code.forks.forksTitle')} isEmpty={data.forks.length === 0} empty={t('code.forks.noForks')}>
          {data.forks.map((fork) => (
            <ListRow
              key={fork.sessionId}
              title={fork.title}
              description={t('code.forks.from', { index: fork.fromStepIndex })}
            />
          ))}
        </RowList>
      </Stack>
      <Stack gap="2">
        <Text weight="semibold">{t('code.forks.replaysTitle')}</Text>
        <RowList
          label={t('code.forks.replaysTitle')}
          isEmpty={data.replays.length === 0}
          empty={t('code.forks.noReplays')}
        >
          {data.replays.map((replay) => (
            <ListRow
              key={replay.sessionId}
              title={replay.title}
              description={
                replay.matched === null
                  ? t('code.forks.replayRow', { model: replay.modelName ?? '' })
                  : `${t('code.forks.replayRow', { model: replay.modelName ?? '' })} · ${t('code.forks.replayMatched', replay.matched)}`
              }
            />
          ))}
        </RowList>
      </Stack>
      {data.models.length === 0 ? null : (
        <Stack gap="2">
          <Text weight="semibold">{t('code.forks.replayTitle')}</Text>
          <Select
            label={t('code.forks.replayModel')}
            value={model}
            options={data.models.map((m) => ({ value: m.id, label: t('code.forks.model', { name: m.name }) }))}
            onChange={setModel}
          />
          <SegmentedControl
            label={t('code.forks.onUnmatched')}
            value={onUnmatched}
            options={[
              { value: 'gap', label: t('code.forks.onUnmatchedGap') },
              { value: 'stop', label: t('code.forks.onUnmatchedStop') },
            ]}
            onChange={setOnUnmatched}
          />
          <div>
            <Button
              disabled={model === ''}
              onClick={() => {
                void source.replay(sessionId, model, onUnmatched).then(
                  (result) => {
                    setReplayed(result);
                    toast.show({ title: t('code.forks.replayDone', { model: result.modelName }), tone: 'success' });
                  },
                  () => {
                    toast.show({ title: t('code.forks.replayFailed'), tone: 'danger' });
                  },
                );
              }}
            >
              {t('code.forks.replayStart')}
            </Button>
          </div>
          {replayed === null ? null : (
            <div role="status">
              <Text>
                {t('code.forks.result', {
                  exact: replayed.matched.exact,
                  sameTool: replayed.matched.sameTool,
                  unmatched: replayed.matched.unmatched,
                })}
              </Text>
              <Text tone="muted">{t('code.forks.writes', { count: replayed.writesAnswered })}</Text>
              {replayed.stopped ? <Text tone="muted">{t('code.forks.stopped')}</Text> : null}
            </div>
          )}
        </Stack>
      )}
    </Stack>
  );
}
