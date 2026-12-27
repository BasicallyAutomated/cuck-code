/**
 * AppView — an app, live (the props' JSDoc in ../../types.ts says when to use it). A block app: the runtime (records
 * and actions from the props, the variables as state here) in context, then the top-level blocks through the
 * registry. A code app: the caller's `code` slot, or a notice when there is none (the build does not run code apps).
 */
import { useMemo, useState } from 'react';
import type { AppVariable, BlockAppDocument } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type {
  AppBlockRegistry,
  AppCollectionClear,
  AppRecordAdd,
  AppRecordDelete,
  AppRuntime,
  AppVariableValue,
  AppViewProps,
} from '../../types.ts';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { AppBlockList } from '../AppBlockList/AppBlockList.tsx';
import { APP_BLOCKS } from '../registry.ts';
import { AppRuntimeContext, evaluate, numericValue } from '../runtime.ts';
import styles from './AppView.module.css';

const LOADING = { status: 'loading' } as const;

export function AppView({
  document,
  label,
  records,
  onAddRecord,
  onDeleteRecord,
  onClearCollection,
  images,
  loadModel,
  code,
  registry = APP_BLOCKS,
  headingLevel = 2,
}: AppViewProps) {
  if (document.kind === 'code') {
    return (
      <section aria-label={label} className={styles['app-view']} data-ui="app-view" data-kind="code">
        {code ?? (
          <EmptyState
            icon="appCode"
            title={t('ui.apps.code.unavailable.title')}
            description={t('ui.apps.code.unavailable.description')}
          />
        )}
      </section>
    );
  }
  return (
    <BlockApp
      document={document}
      label={label}
      records={records}
      onAddRecord={onAddRecord}
      onDeleteRecord={onDeleteRecord}
      onClearCollection={onClearCollection}
      images={images}
      loadModel={loadModel}
      registry={registry}
      headingLevel={headingLevel}
    />
  );
}

interface BlockAppProps {
  readonly document: BlockAppDocument;
  readonly label: AppViewProps['label'];
  readonly records: AppViewProps['records'];
  readonly onAddRecord: AppRecordAdd | undefined;
  readonly onDeleteRecord: AppRecordDelete | undefined;
  readonly onClearCollection: AppCollectionClear | undefined;
  readonly images: AppViewProps['images'];
  readonly loadModel: AppViewProps['loadModel'];
  readonly registry: AppBlockRegistry;
  readonly headingLevel: 2 | 3;
}

function BlockApp({
  document,
  label,
  records,
  onAddRecord,
  onDeleteRecord,
  onClearCollection,
  images,
  loadModel,
  registry,
  headingLevel,
}: BlockAppProps) {
  /** Values the person set; a variable without one is at its `initial`. */
  const [values, setValues] = useState<ReadonlyMap<string, AppVariableValue>>(() => new Map());

  const runtime = useMemo<AppRuntime>(() => {
    const variables = new Map<string, AppVariable>(
      (document.variables ?? []).map((variable) => [variable.id, variable]),
    );
    const collections = new Map((document.collections ?? []).map((collection) => [collection.id, collection]));
    const valueOf = (id: string): AppVariableValue | undefined => values.get(id) ?? variables.get(id)?.initial;
    const numberOf = (id: string): number | undefined => {
      const variable = variables.get(id);
      return variable === undefined ? undefined : numericValue(variable, values.get(id));
    };
    return {
      document,
      collection: (id) => collections.get(id),
      records: (id) => records[id] ?? LOADING,
      variable: (id) => variables.get(id),
      value: valueOf,
      setValue: (id, value) => {
        setValues((current) => new Map(current).set(id, value));
      },
      resetValues: () => {
        setValues(new Map());
      },
      evaluate: (expression) => evaluate(expression, numberOf),
      addRecord: onAddRecord ?? null,
      deleteRecord: onDeleteRecord ?? null,
      clearCollection: onClearCollection ?? null,
      image: (url) => images?.[url] ?? null,
      loadModel: loadModel ?? null,
      headingLevel,
      registry,
    };
  }, [
    document,
    records,
    values,
    onAddRecord,
    onDeleteRecord,
    onClearCollection,
    images,
    loadModel,
    headingLevel,
    registry,
  ]);

  return (
    <AppRuntimeContext value={runtime}>
      <section aria-label={label} className={styles['app-view']} data-ui="app-view" data-kind="blocks">
        <AppBlockList blocks={document.blocks} />
      </section>
    </AppRuntimeContext>
  );
}
