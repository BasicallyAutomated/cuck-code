/**
 * Compare (capability `lab.compare`): one prompt answered by two or three models side by side, streaming. The form
 * (the prompt and the models, from `listModels` through StateView) validates on submit; each answer is a ColumnPanel
 * in a CompareGrid whose body renders the column's markdown as it streams (use-compare.ts runs the streams). Stop one
 * column or all; "New comparison" clears them. The models' words are server data; everything else is catalog text.
 */
import { useCallback, useId, useState, useSyncExternalStore } from 'react';
import type { ListModelsResult, ModelInfo } from '../../api/contract/index.ts';
import { MarkdownBlocks } from '../../app/markdown/index.ts';
import { useServices } from '../../app/services.ts';
import { formatCount, pluralForm, toAsyncState } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Button,
  Checkbox,
  ColumnPanel,
  CompareGrid,
  Form,
  Inline,
  Stack,
  StateView,
  Text,
  TextArea,
  type ActionSpec,
  type FormFieldError,
  type MetaItem,
  type StatusSpec,
  type Tone,
} from '@cuckcode/ui';
import { useQuery } from '@tanstack/react-query';
import { formatMs } from './format.ts';
import { labModelsQuery } from './queries.ts';
import { useCompare, type CompareColumn, type CompareStatus } from './use-compare.ts';
import styles from './lab.module.css';

/** Fewest and most models one comparison takes. */
export const COMPARE_MIN_MODELS = 2;
export const COMPARE_MAX_MODELS = 3;

const PROMPT_ID = 'lab-compare-prompt';
const MODELS_ID = 'lab-compare-models';

const STATUS_TONE: Readonly<Record<CompareStatus, Tone>> = {
  starting: 'neutral',
  streaming: 'accent',
  done: 'success',
  stopped: 'neutral',
  error: 'danger',
};

/** The first available models, as many as a comparison starts with. */
const defaultSelection = (models: readonly ModelInfo[]): readonly string[] =>
  models
    .filter((model) => model.available)
    .slice(0, COMPARE_MIN_MODELS)
    .map((model) => model.id);

export function CompareView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(labModelsQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="4">
      <Text size="sm" tone="muted">
        {t('lab.compare.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('lab.compare.models.regionLabel')}
        isEmpty={(result: ListModelsResult) => result.models.length === 0}
        empty={{
          icon: 'compare',
          title: t('lab.compare.models.empty.title'),
          description: t('lab.compare.models.empty.description'),
        }}
        errorTitle={t('lab.compare.models.errorTitle')}
      >
        {(result) => <Comparison models={result.models} />}
      </StateView>
    </Stack>
  );
}

function Comparison({ models }: { readonly models: readonly ModelInfo[] }) {
  const t = useCopy();
  const run = useCompare();
  const groupLabelId = useId();
  const [prompt, setPrompt] = useState('');
  const [selected, setSelected] = useState<readonly string[]>(() => defaultSelection(models));
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const promptError = errors.find((error) => error.fieldId === PROMPT_ID)?.message;
  const modelsError = errors.find((error) => error.fieldId === MODELS_ID)?.message;
  const firstAvailable = models.find((model) => model.available)?.id;

  const submit = (): void => {
    if (run.running) return;
    const next: FormFieldError[] = [];
    if (prompt.trim() === '') next.push({ fieldId: PROMPT_ID, message: t('lab.compare.prompt.required') });
    if (selected.length < COMPARE_MIN_MODELS || selected.length > COMPARE_MAX_MODELS) {
      next.push({ fieldId: MODELS_ID, message: t('lab.compare.models.count') });
    }
    setErrors(next);
    if (next.length > 0) return;
    run.start(
      prompt.trim(),
      models.filter((model) => selected.includes(model.id)).map((model) => ({ id: model.id, name: model.name })),
    );
  };

  const toggle = (modelId: string, checked: boolean): void => {
    setSelected((current) => (checked ? [...current, modelId] : current.filter((id) => id !== modelId)));
    setErrors((current) => current.filter((error) => error.fieldId !== MODELS_ID));
  };

  return (
    <Stack gap="6">
      <Form onSubmit={submit} errors={errors} label={t('lab.compare.formLabel')}>
        <Stack gap="4">
          <TextArea
            id={PROMPT_ID}
            label={t('lab.compare.prompt.label')}
            placeholder={t('lab.compare.prompt.placeholder')}
            value={prompt}
            rows={3}
            onChange={(value) => {
              setPrompt(value);
              if (promptError !== undefined) setErrors((current) => current.filter((e) => e.fieldId !== PROMPT_ID));
            }}
            {...(promptError === undefined ? {} : { error: promptError })}
          />
          <Stack gap="2" role="group" aria-labelledby={groupLabelId}>
            <Stack gap="0.5">
              <Text id={groupLabelId} size="sm" weight="semibold">
                {t('lab.compare.models.label')}
              </Text>
              <Text size="xs" tone="muted">
                {t('lab.compare.models.description')}
              </Text>
            </Stack>
            <Inline gap="4" wrap>
              {models.map((model) => (
                <Checkbox
                  key={model.id}
                  {...(model.id === firstAvailable ? { id: MODELS_ID } : {})}
                  label={
                    model.available
                      ? t('lab.compare.models.option', { model: model.name })
                      : t('lab.compare.models.unavailable', { model: model.name })
                  }
                  checked={selected.includes(model.id)}
                  disabled={!model.available || run.running}
                  onChange={(checked) => {
                    toggle(model.id, checked);
                  }}
                  {...(model.id === firstAvailable && modelsError !== undefined ? { error: modelsError } : {})}
                />
              ))}
            </Inline>
          </Stack>
          <Inline gap="2" wrap>
            <Button type="submit" variant="primary" icon="compare" loading={run.running}>
              {t('lab.compare.run')}
            </Button>
            {run.running ? (
              <Button variant="secondary" icon="stop" onClick={run.stopAll}>
                {t('lab.compare.stopAll')}
              </Button>
            ) : null}
            {!run.running && run.columns.length > 0 ? (
              <Button variant="ghost" icon="regenerate" onClick={run.reset}>
                {t('lab.compare.reset')}
              </Button>
            ) : null}
          </Inline>
        </Stack>
      </Form>
      {run.columns.length === 0 ? null : (
        <CompareGrid label={t('lab.compare.resultsLabel')} columns={run.columns.length >= 3 ? 3 : 2}>
          {run.columns.map((column) => (
            <CompareAnswer key={column.docId} column={column} onStop={run.stop} />
          ))}
        </CompareGrid>
      )}
    </Stack>
  );
}

function CompareAnswer({
  column,
  onStop,
}: {
  readonly column: CompareColumn;
  readonly onStop: (docId: string) => void;
}) {
  const t = useCopy();
  const { markdown } = useServices();
  const rendered = useSyncExternalStore(
    (listener) => markdown.store.subscribe(column.docId, listener),
    () => markdown.store.get(column.docId),
  );
  const live = column.status === 'starting' || column.status === 'streaming';
  const status: StatusSpec = {
    tone: STATUS_TONE[column.status],
    label: t(`lab.compare.status.${column.status}`),
    ...(live ? { progress: null } : {}),
  };
  const meta: MetaItem[] = [];
  if (column.usage !== null) {
    const tokens = column.usage.inputTokens + column.usage.outputTokens;
    meta.push({
      id: 'tokens',
      label:
        pluralForm(tokens) === 'one'
          ? t('lab.compare.tokens.one', { count: formatCount(tokens) })
          : t('lab.compare.tokens.other', { count: formatCount(tokens) }),
    });
  }
  if (column.elapsedMs !== null && column.status === 'done') {
    meta.push({ id: 'took', label: t('lab.compare.took', { duration: formatMs(column.elapsedMs) }) });
  }
  const actions: ActionSpec[] = live
    ? [
        {
          id: 'stop',
          label: t('lab.compare.stop', { model: column.modelName }),
          icon: 'stop',
          iconOnly: true,
          onSelect: () => {
            onStop(column.docId);
          },
        },
      ]
    : [];

  return (
    <ColumnPanel
      title={column.modelName}
      status={status}
      meta={meta}
      actions={actions}
      actionsLabel={t('lab.compare.columnActions', { model: column.modelName })}
      busy={live}
      maxHeight="viewport"
    >
      <div className={styles['answer']}>
        {rendered !== undefined && rendered.status !== 'pending' && !column.blank ? (
          <MarkdownBlocks message={rendered} />
        ) : live ? (
          <Text size="sm" tone="muted">
            {t('lab.compare.waiting')}
          </Text>
        ) : column.status === 'stopped' ? (
          <Text size="sm" tone="muted">
            {t('lab.compare.stoppedEmpty')}
          </Text>
        ) : null}
        {column.status === 'error' && column.error !== null ? (
          <Text size="sm" tone="danger">
            {t(`errors.code.${column.error.code}`)}
          </Text>
        ) : null}
      </div>
    </ColumnPanel>
  );
}
