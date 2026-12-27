/**
 * Project settings › Default worker model (2026-11-29): the model a subagent on this app's own agent runs on
 * when the agent starting it names none (`settings.defaultWorkerModel`; `start_subagent`'s `harness: 'cuck-code'`,
 * @cuckcode/agent-runtime/subagents › harness.ts). The choices are the models `GET /v1/models` lists as usable now,
 * after None (the app picks, by its routing). A saved model the list no longer has stays shown, marked as such, so
 * opening the settings and saving them never changes it unasked; while the list loads (or if it cannot) the select
 * offers None and the saved model, and says why the rest is missing.
 */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Select, Stack, Text } from '@cuckcode/ui';

/** None: the app picks (no model id is empty: the server keeps a non-empty id or null). */
const NONE = '';

export function DefaultWorkerModelSelect({
  value,
  onChange,
}: {
  readonly value: string | null;
  readonly onChange: (modelId: string | null) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  // The same list (and cache) the composer's model picker reads.
  const models = useQuery({
    queryKey: ['code', 'models'],
    queryFn: ({ signal }) => api.listModels({ signal }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const usable = (models.data?.models ?? []).filter((model) => model.available);
  const unlisted = value !== null && !usable.some((model) => model.id === value);
  return (
    <Stack gap="1">
      <Select<string>
        id="code-settings-worker-model"
        label={t('code.settings.defaultWorkerModel')}
        description={t('code.settings.defaultWorkerModelDescription')}
        value={value ?? NONE}
        options={[
          { value: NONE, label: t('code.settings.defaultWorkerModelNone') },
          ...usable.map((model) => ({
            value: model.id,
            label: t('code.settings.defaultWorkerModelOption', { name: model.name }),
          })),
          ...(unlisted && models.isSuccess
            ? [{ value, label: t('code.settings.defaultWorkerModelUnlisted', { id: value }) }]
            : unlisted
              ? [{ value, label: t('code.settings.defaultWorkerModelOption', { name: value }) }]
              : []),
        ]}
        onChange={(next) => {
          onChange(next === NONE ? null : next);
        }}
      />
      {models.isError ? (
        <Text size="sm" tone="muted">
          {t('code.settings.defaultWorkerModelListFailed')}
        </Text>
      ) : null}
    </Stack>
  );
}
