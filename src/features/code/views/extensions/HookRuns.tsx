/** A project's latest hook runs (A5.2): which hook, the event, what it decided and how it ended. */
import type { CodeHook, HookRun } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Inline, ListRow, RowList, Stack, Text } from '@cuckcode/ui';

export function HookRuns({ runs, hooks }: { readonly runs: readonly HookRun[]; readonly hooks: readonly CodeHook[] }) {
  const t = useCopy();
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('code.extensions.hooks.runs')}</Text>
      <RowList
        label={t('code.extensions.hooks.runs')}
        isEmpty={runs.length === 0}
        empty={t('code.extensions.hooks.runsEmpty')}
      >
        {runs.map((run, index) => (
          <ListRow
            key={`${run.hookId}-${run.at}-${String(index)}`}
            title={hooks.find((hook) => hook.id === run.hookId)?.command ?? run.hookId}
            titleMono
            {...(run.verdict.reason === null ? {} : { description: run.verdict.reason })}
            meta={[{ id: 'at', label: t(`code.extensions.hooks.event.${run.event}`), time: run.at }]}
            badges={
              <Inline>
                <Badge tone={run.outcome === 'ran' ? 'neutral' : 'warning'}>
                  {t(`code.extensions.hooks.run.${run.outcome}`)}
                </Badge>
                {run.verdict.decision === 'continue' ? null : (
                  <Badge tone={run.verdict.decision === 'allow' ? 'success' : 'danger'}>
                    {t(`code.extensions.hooks.decision.${run.verdict.decision}`)}
                  </Badge>
                )}
              </Inline>
            }
          />
        ))}
      </RowList>
    </Stack>
  );
}
