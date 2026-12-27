/**
 * AppPropertyField — the editor of one block property, chosen by its spec kind (the props' JSDoc in ../../types.ts
 * says when to use it). Names come from the catalog (`ui.apps.properties.names`), the property's spec line is the
 * field's description. An optional property can be cleared (an empty text, "Default" in a choice): `onChange(undefined)`
 * removes it from the block. A collection, field or variable that no longer exists shows as "Choose…" with the
 * validator's issue as the error.
 */
import { useId } from 'react';
import {
  APP_ACTION_KINDS,
  APP_AGGREGATE_OPS,
  CREATED_AT_COLUMN,
  type AppAction,
  type AppAggregateOp,
  type AppCollection,
  type AppTab,
  type AppValue,
  type BlockAppDocument,
} from '../../contract/index.ts';
import type { MetricFormat } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppPropertyFieldProps, CopyText, SelectOption } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Select } from '../../Select/Select.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { dataText } from '../runtime.ts';

/** The empty choice of a Select: "Choose…" or "Default". */
const NONE = '';

/** Every property name of the block library (the catalog names each). */
type PropName =
  | 'text'
  | 'level'
  | 'tone'
  | 'src'
  | 'alt'
  | 'collection'
  | 'fields'
  | 'submitLabel'
  | 'title'
  | 'variable'
  | 'columns'
  | 'allowDelete'
  | 'primary'
  | 'secondary'
  | 'chart'
  | 'groupBy'
  | 'measure'
  | 'label'
  | 'value'
  | 'format'
  | 'action'
  | 'tabs'
  | 'children';

const nameOf = (name: string): CopyText => t(`ui.apps.properties.names.${name as PropName}`);

const optionLabel = (name: string, value: string | number): CopyText => {
  switch (name) {
    case 'level':
      return t(`ui.apps.properties.options.level.${String(value) as '2' | '3'}`);
    case 'tone':
      return t(`ui.apps.properties.options.tone.${value as 'default' | 'muted' | 'primary' | 'secondary' | 'danger'}`);
    case 'chart':
      return t(`ui.apps.properties.options.chart.${value as 'bar' | 'line' | 'donut'}`);
    case 'columns':
      return t('ui.apps.properties.options.columns', { count: Number(value) });
    default:
      return dataText(String(value));
  }
};

const collectionOf = (document: BlockAppDocument, id: unknown): AppCollection | undefined =>
  (document.collections ?? []).find((collection) => collection.id === id);

/** A Select over ids, with "Choose…" first when the value is not one of them. */
function IdSelect({
  label,
  value,
  options,
  onChange,
  error,
  allowNone = false,
  description,
}: {
  readonly label: CopyText;
  readonly value: unknown;
  readonly options: readonly SelectOption<string>[];
  readonly onChange: (value: string | undefined) => void;
  readonly error?: CopyText | undefined;
  readonly allowNone?: boolean;
  readonly description?: CopyText | undefined;
}) {
  const current = typeof value === 'string' && options.some((option) => option.value === value) ? value : NONE;
  const none = allowNone
    ? [{ value: NONE, label: t('ui.apps.properties.none') }]
    : current === NONE
      ? [{ value: NONE, label: t('ui.apps.values.choose') }]
      : [];
  return (
    <Select
      label={label}
      value={current}
      options={[...none, ...options]}
      onChange={(next) => {
        onChange(next === NONE ? undefined : next);
      }}
      {...(error === undefined ? {} : { error })}
      {...(description === undefined ? {} : { description })}
    />
  );
}

const collectionOptions = (document: BlockAppDocument): SelectOption<string>[] =>
  (document.collections ?? []).map((collection) => ({ value: collection.id, label: dataText(collection.label) }));

const variableOptions = (document: BlockAppDocument): SelectOption<string>[] =>
  (document.variables ?? []).map((variable) => ({ value: variable.id, label: dataText(variable.label) }));

function fieldOptions(
  collection: AppCollection | undefined,
  options: { readonly types?: readonly string[]; readonly createdAt?: boolean } = {},
): SelectOption<string>[] {
  const fields = (collection?.fields ?? [])
    .filter((field) => options.types === undefined || options.types.includes(field.type))
    .map((field) => ({ value: field.id, label: dataText(field.label) }));
  return options.createdAt === true
    ? [...fields, { value: CREATED_AT_COLUMN, label: t('ui.apps.values.createdAt') }]
    : fields;
}

export function AppPropertyField({ name, entry, value, onChange, block, document, error }: AppPropertyFieldProps) {
  const { spec } = entry;
  const label = nameOf(name);
  const description = dataText(entry.describe);
  const optional = entry.optional === true;
  const shared = { label, description, ...(error === undefined ? {} : { error }) };
  const blockCollection = collectionOf(document, (block as { readonly collection?: unknown }).collection);
  switch (spec.kind) {
    case 'text': {
      const text = typeof value === 'string' ? value : '';
      const change = (next: string): void => {
        onChange(next === '' && optional ? undefined : next);
      };
      return spec.multiline === true ? (
        <TextArea {...shared} value={text} onChange={change} rows={4} />
      ) : (
        <TextField {...shared} value={text} onChange={change} />
      );
    }
    case 'enum': {
      const options = spec.values.map((option) => ({ value: String(option), label: optionLabel(name, option) }));
      const current = typeof value === 'string' || typeof value === 'number' ? String(value) : NONE;
      return (
        <Select
          {...shared}
          value={current}
          options={[...(optional ? [{ value: NONE, label: t('ui.apps.properties.default') }] : []), ...options]}
          onChange={(next) => {
            if (next === NONE) {
              onChange(undefined);
              return;
            }
            const original = spec.values.find((option) => String(option) === next);
            onChange(original);
          }}
        />
      );
    }
    case 'boolean':
      return (
        <Switch
          label={label}
          description={description}
          checked={value === true}
          onChange={(next) => {
            onChange(next ? true : optional ? undefined : false);
          }}
        />
      );
    case 'imageUrl':
    case 'modelUrl':
      return (
        <TextField
          {...shared}
          type="url"
          value={typeof value === 'string' ? value : ''}
          onChange={(next) => {
            onChange(next);
          }}
        />
      );
    case 'collection':
      return (
        <IdSelect
          {...shared}
          value={value}
          options={collectionOptions(document)}
          onChange={(next) => {
            onChange(next ?? '');
          }}
        />
      );
    case 'field':
      return (
        <IdSelect
          {...shared}
          value={value}
          allowNone={optional}
          options={fieldOptions(blockCollection, {
            ...(spec.types === undefined ? {} : { types: spec.types }),
            createdAt: spec.createdAt === true,
          })}
          onChange={(next) => {
            onChange(next ?? (optional ? undefined : ''));
          }}
        />
      );
    case 'fields':
      return (
        <FieldsEditor
          label={label}
          description={description}
          error={error}
          value={Array.isArray(value) ? (value as readonly string[]) : []}
          options={fieldOptions(blockCollection, { createdAt: spec.createdAt === true })}
          onChange={onChange}
        />
      );
    case 'variable':
      return (
        <IdSelect
          {...shared}
          value={value}
          options={variableOptions(document)}
          onChange={(next) => {
            onChange(next ?? '');
          }}
        />
      );
    case 'measure':
      return (
        <MeasureEditor
          label={label}
          error={error}
          value={value as { readonly op: AppAggregateOp; readonly field?: string } | undefined}
          collection={blockCollection}
          onChange={onChange}
        />
      );
    case 'value':
      return (
        <ValueEditor
          label={label}
          error={error}
          value={value as AppValue | undefined}
          document={document}
          onChange={onChange}
        />
      );
    case 'action':
      return (
        <ActionEditor
          label={label}
          error={error}
          value={value as AppAction | undefined}
          document={document}
          onChange={onChange}
        />
      );
    case 'format':
      return <FormatEditor label={label} value={value as MetricFormat | undefined} onChange={onChange} />;
    case 'tabs':
      return (
        <TabsEditor
          label={label}
          blockId={block.id}
          value={Array.isArray(value) ? (value as readonly AppTab[]) : []}
          onChange={onChange}
        />
      );
    case 'children':
      return null;
  }
}

/** A labelled group of controls (a property made of several). */
function Group({
  label,
  error,
  children,
}: {
  readonly label: CopyText;
  readonly error?: CopyText | undefined;
  readonly children: React.ReactNode;
}) {
  const id = useId();
  return (
    <Stack gap="2" role="group" aria-labelledby={id}>
      <Text as="span" size="sm" weight="medium" id={id}>
        {label}
      </Text>
      {children}
      {error === undefined ? null : (
        <Text size="sm" tone="danger">
          {error}
        </Text>
      )}
    </Stack>
  );
}

function FieldsEditor({
  label,
  description,
  error,
  value,
  options,
  onChange,
}: {
  readonly label: CopyText;
  readonly description: CopyText;
  readonly error: CopyText | undefined;
  readonly value: readonly string[];
  readonly options: readonly SelectOption<string>[];
  readonly onChange: (value: unknown) => void;
}) {
  return (
    <Group label={label} error={error}>
      <Text size="sm" tone="muted">
        {description}
      </Text>
      {options.map((option) => (
        <Checkbox
          key={option.value}
          label={option.label}
          checked={value.includes(option.value)}
          onChange={(checked) => {
            // Keep the chosen ones in their current order; a new one goes at the end.
            onChange(checked ? [...value, option.value] : value.filter((id) => id !== option.value));
          }}
        />
      ))}
    </Group>
  );
}

const opOptions = (): SelectOption<AppAggregateOp>[] =>
  APP_AGGREGATE_OPS.map((op) => ({ value: op, label: t(`ui.apps.properties.ops.${op}`) }));

function MeasureEditor({
  label,
  error,
  value,
  collection,
  onChange,
}: {
  readonly label: CopyText;
  readonly error: CopyText | undefined;
  readonly value: { readonly op: AppAggregateOp; readonly field?: string } | undefined;
  readonly collection: AppCollection | undefined;
  readonly onChange: (value: unknown) => void;
}) {
  const op = value?.op ?? 'count';
  return (
    <Group label={label} error={error}>
      <Select
        label={t('ui.apps.properties.op')}
        value={op}
        options={opOptions()}
        onChange={(next) => {
          onChange(next === 'count' ? { op: next } : { op: next, field: value?.field ?? '' });
        }}
      />
      {op === 'count' ? null : (
        <IdSelect
          label={t('ui.apps.properties.measureField')}
          value={value?.field}
          options={fieldOptions(collection, { types: ['number'] })}
          onChange={(field) => {
            onChange({ op, field: field ?? '' });
          }}
        />
      )}
    </Group>
  );
}

function ValueEditor({
  label,
  error,
  value,
  document,
  onChange,
}: {
  readonly label: CopyText;
  readonly error: CopyText | undefined;
  readonly value: AppValue | undefined;
  readonly document: BlockAppDocument;
  readonly onChange: (value: unknown) => void;
}) {
  const kind = value?.kind ?? 'expression';
  const firstCollection = document.collections?.[0]?.id ?? '';
  return (
    <Group label={label} error={error}>
      <SegmentedControl
        label={t('ui.apps.properties.valueKind')}
        value={kind}
        options={[
          { value: 'aggregate', label: t('ui.apps.properties.valueKinds.aggregate') },
          { value: 'expression', label: t('ui.apps.properties.valueKinds.expression') },
        ]}
        onChange={(next) => {
          onChange(
            next === 'aggregate'
              ? { kind: 'aggregate', collection: firstCollection, op: 'count' }
              : { kind: 'expression', expression: document.variables?.[0]?.id ?? '0' },
          );
        }}
      />
      {value?.kind === 'aggregate' ? (
        <>
          <IdSelect
            label={nameOf('collection')}
            value={value.collection}
            options={collectionOptions(document)}
            onChange={(collection) => {
              onChange({ ...value, collection: collection ?? '' });
            }}
          />
          <MeasureEditor
            label={t('ui.apps.properties.names.measure')}
            error={undefined}
            value={{ op: value.op, ...(value.field === undefined ? {} : { field: value.field }) }}
            collection={collectionOf(document, value.collection)}
            onChange={(measure) => {
              onChange({ kind: 'aggregate', collection: value.collection, ...(measure as object) });
            }}
          />
        </>
      ) : (
        <ExpressionField
          value={value?.kind === 'expression' ? value.expression : ''}
          document={document}
          onChange={(expression) => {
            onChange({ kind: 'expression', expression });
          }}
        />
      )}
    </Group>
  );
}

/** An expression's text field; its description lists the variables it may use. */
function ExpressionField({
  value,
  document,
  onChange,
  label,
}: {
  readonly value: string;
  readonly document: BlockAppDocument;
  readonly onChange: (value: string) => void;
  readonly label?: CopyText;
}) {
  const names = (document.variables ?? []).map((variable) => variable.id).join(', ');
  return (
    <TextField
      label={label ?? t('ui.apps.properties.expression')}
      description={
        names === '' ? t('ui.apps.properties.expressionNoVariables') : t('ui.apps.properties.expressionHint', { names })
      }
      value={value}
      onChange={onChange}
    />
  );
}

function ActionEditor({
  label,
  error,
  value,
  document,
  onChange,
}: {
  readonly label: CopyText;
  readonly error: CopyText | undefined;
  readonly value: AppAction | undefined;
  readonly document: BlockAppDocument;
  readonly onChange: (value: unknown) => void;
}) {
  const kind = value?.kind ?? 'resetVariables';
  const firstCollection = document.collections?.[0]?.id ?? '';
  const start = (next: AppAction['kind']): AppAction => {
    switch (next) {
      case 'addRecord':
        return { kind: next, collection: firstCollection, values: [] };
      case 'clearCollection':
        return { kind: next, collection: firstCollection };
      case 'setVariable':
        return { kind: next, variable: document.variables?.[0]?.id ?? '', expression: '0' };
      case 'resetVariables':
        return { kind: next };
    }
  };
  return (
    <Group label={label} error={error}>
      <Select
        label={t('ui.apps.properties.actionKind')}
        value={kind}
        options={APP_ACTION_KINDS.map((option) => ({
          value: option,
          label: t(`ui.apps.properties.actions.${option}`),
        }))}
        onChange={(next) => {
          onChange(start(next));
        }}
      />
      {value?.kind === 'addRecord' || value?.kind === 'clearCollection' ? (
        <IdSelect
          label={nameOf('collection')}
          value={value.collection}
          options={collectionOptions(document)}
          onChange={(collection) => {
            onChange(
              value.kind === 'addRecord'
                ? { ...value, collection: collection ?? '', values: [] }
                : { ...value, collection: collection ?? '' },
            );
          }}
        />
      ) : null}
      {value?.kind === 'addRecord'
        ? (collectionOf(document, value.collection)?.fields ?? [])
            .filter((field) => field.type === 'number' || field.type === 'boolean')
            .map((field) => {
              const current = value.values.find((entry) => entry.field === field.id)?.expression ?? '';
              return (
                <ExpressionField
                  key={field.id}
                  label={dataText(field.label)}
                  value={current}
                  document={document}
                  onChange={(expression) => {
                    const others = value.values.filter((entry) => entry.field !== field.id);
                    onChange({
                      ...value,
                      values: expression === '' ? others : [...others, { field: field.id, expression }],
                    });
                  }}
                />
              );
            })
        : null}
      {value?.kind === 'setVariable' ? (
        <>
          <IdSelect
            label={nameOf('variable')}
            value={value.variable}
            options={variableOptions(document)}
            onChange={(variable) => {
              onChange({ ...value, variable: variable ?? '' });
            }}
          />
          <ExpressionField
            value={value.expression}
            document={document}
            onChange={(expression) => {
              onChange({ ...value, expression });
            }}
          />
        </>
      ) : null}
    </Group>
  );
}

const FORMAT_KINDS = ['number', 'compact', 'percent', 'duration', 'currency'] as const;

function FormatEditor({
  label,
  value,
  onChange,
}: {
  readonly label: CopyText;
  readonly value: MetricFormat | undefined;
  readonly onChange: (value: unknown) => void;
}) {
  const kind = value?.kind ?? NONE;
  return (
    <Group label={label}>
      <Select
        label={t('ui.apps.properties.formatKind')}
        value={kind}
        options={[
          { value: NONE, label: t('ui.apps.properties.default') },
          ...FORMAT_KINDS.map((option) => ({ value: option, label: t(`ui.apps.properties.formats.${option}`) })),
        ]}
        onChange={(next) => {
          if (next === NONE) onChange(undefined);
          else if (next === 'currency') onChange({ kind: next, currency: 'USD' });
          else onChange({ kind: next });
        }}
      />
      {value?.kind === 'currency' ? (
        <TextField
          label={t('ui.apps.properties.currency')}
          value={value.currency}
          onChange={(currency) => {
            onChange({ kind: 'currency', currency: currency.toUpperCase() });
          }}
        />
      ) : null}
    </Group>
  );
}

function TabsEditor({
  label,
  blockId,
  value,
  onChange,
}: {
  readonly label: CopyText;
  readonly blockId: string;
  readonly value: readonly AppTab[];
  readonly onChange: (value: unknown) => void;
}) {
  const freshId = (): string => {
    let n = value.length + 1;
    while (value.some((tab) => tab.id === `${blockId}-tab-${String(n)}`)) n += 1;
    return `${blockId}-tab-${String(n)}`;
  };
  return (
    <Group label={label}>
      {value.map((tab, index) => (
        <Inline key={tab.id} gap="2" align="end">
          <TextField
            label={t('ui.apps.properties.tabLabel', { number: index + 1 })}
            value={tab.label}
            onChange={(next) => {
              onChange(value.map((candidate) => (candidate.id === tab.id ? { ...candidate, label: next } : candidate)));
            }}
          />
          <IconButton
            icon="trash"
            variant="ghost"
            label={t('ui.apps.properties.removeTab', { label: tab.label })}
            disabled={value.length <= 1}
            onClick={() => {
              onChange(value.filter((candidate) => candidate.id !== tab.id));
            }}
          />
        </Inline>
      ))}
      <Inline>
        <Button
          variant="secondary"
          size="sm"
          icon="plus"
          onClick={() => {
            onChange([
              ...value,
              { id: freshId(), label: t('ui.apps.defaults.tab', { number: value.length + 1 }), children: [] },
            ]);
          }}
        >
          {t('ui.apps.properties.addTab')}
        </Button>
      </Inline>
    </Group>
  );
}
