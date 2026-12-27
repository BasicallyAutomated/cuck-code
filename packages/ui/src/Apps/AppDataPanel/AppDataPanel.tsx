/**
 * AppDataPanel — an app's data model (the props' JSDoc in ../../types.ts says when to use it): its collections, each
 * on a Card with its name and fields (name, type, required, a choice's options one per line), and its inputs
 * (variables: name, type and their values). Ids never change when a name does, so blocks keep pointing at what
 * they used; removing something blocks use leaves issues the builder lists.
 */
import {
  APP_FIELD_TYPES,
  APP_LIMITS,
  APP_VARIABLE_TYPES,
  type AppChoiceOption,
  type AppCollection,
  type AppField,
  type AppFieldType,
  type AppVariable,
  type AppVariableType,
} from '../../contract/index.ts';
import { t } from '../../adapters/strings.ts';
import type { AppDataPanelProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Card } from '../../Card/Card.tsx';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { Select } from '../../Select/Select.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { dataText } from '../runtime.ts';

/** An id like `<prefix>-<n>` that `taken` does not hold. */
function freshId(prefix: string, taken: readonly string[]): string {
  let n = taken.length + 1;
  while (taken.includes(`${prefix}-${String(n)}`)) n += 1;
  return `${prefix}-${String(n)}`;
}

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** A choice variable's options as "Label = value" lines, and back (a line without "=" is worth 0). */
const optionLines = (options: readonly AppChoiceOption[]): string =>
  options.map((option) => `${option.label} = ${String(option.value)}`).join('\n');

function parseOptions(text: string, previous: readonly AppChoiceOption[]): AppChoiceOption[] {
  return lines(text).map((line, index) => {
    const at = line.lastIndexOf('=');
    const label = (at < 0 ? line : line.slice(0, at)).trim();
    const value = at < 0 ? 0 : Number(line.slice(at + 1).trim());
    return {
      id: previous[index]?.id ?? `option-${String(index + 1)}`,
      label,
      value: Number.isFinite(value) ? value : 0,
    };
  });
}

function retypeField(field: AppField, type: AppFieldType): AppField {
  const { options: _options, ...rest } = field;
  return type === 'choice' ? { ...rest, type, options: field.options ?? [] } : { ...rest, type };
}

function retypeVariable(variable: AppVariable, type: AppVariableType): AppVariable {
  const base = { id: variable.id, label: variable.label };
  switch (type) {
    case 'number':
      return { ...base, type, initial: 0 };
    case 'toggle':
      return { ...base, type, initial: false };
    case 'choice':
      return { ...base, type, initial: 'option-1', options: [{ id: 'option-1', label: variable.label, value: 0 }] };
  }
}

export function AppDataPanel({ document, onChange }: AppDataPanelProps) {
  const collections = document.collections ?? [];
  const variables = document.variables ?? [];
  const setCollections = (next: readonly AppCollection[]): void => {
    onChange({ ...document, collections: next });
  };
  const setVariables = (next: readonly AppVariable[]): void => {
    onChange({ ...document, variables: next });
  };
  const changeCollection = (id: string, change: (collection: AppCollection) => AppCollection): void => {
    setCollections(collections.map((collection) => (collection.id === id ? change(collection) : collection)));
  };
  const changeVariable = (id: string, next: AppVariable): void => {
    setVariables(variables.map((variable) => (variable.id === id ? next : variable)));
  };

  return (
    <Stack gap="6">
      <Stack gap="3">
        <Heading level={3} size="md">
          {t('ui.apps.dataPanel.collections')}
        </Heading>
        {collections.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.apps.dataPanel.noCollections')}
          </Text>
        ) : null}
        {collections.map((collection) => (
          <CollectionEditor
            key={collection.id}
            collection={collection}
            onChange={(change) => {
              changeCollection(collection.id, change);
            }}
            onRemove={() => {
              setCollections(collections.filter((candidate) => candidate.id !== collection.id));
            }}
          />
        ))}
        <Inline>
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={collections.length >= APP_LIMITS.collections}
            onClick={() => {
              const id = freshId(
                'collection',
                collections.map((collection) => collection.id),
              );
              const number = collections.length + 1;
              setCollections([
                ...collections,
                {
                  id,
                  label: t('ui.apps.dataPanel.newCollection', { number }),
                  fields: [{ id: 'field-1', label: t('ui.apps.dataPanel.newField', { number: 1 }), type: 'text' }],
                },
              ]);
            }}
          >
            {t('ui.apps.dataPanel.addCollection')}
          </Button>
        </Inline>
      </Stack>
      <Stack gap="3">
        <Heading level={3} size="md">
          {t('ui.apps.dataPanel.variables')}
        </Heading>
        {variables.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.apps.dataPanel.noVariables')}
          </Text>
        ) : null}
        {variables.map((variable) => (
          <VariableEditor
            key={variable.id}
            variable={variable}
            onChange={(next) => {
              changeVariable(variable.id, next);
            }}
            onRemove={() => {
              setVariables(variables.filter((candidate) => candidate.id !== variable.id));
            }}
          />
        ))}
        <Inline>
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={variables.length >= APP_LIMITS.variables}
            onClick={() => {
              const id = freshId(
                'input',
                variables.map((variable) => variable.id),
              );
              setVariables([
                ...variables,
                {
                  id,
                  label: t('ui.apps.dataPanel.newVariable', { number: variables.length + 1 }),
                  type: 'number',
                  initial: 0,
                },
              ]);
            }}
          >
            {t('ui.apps.dataPanel.addVariable')}
          </Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

function CollectionEditor({
  collection,
  onChange,
  onRemove,
}: {
  readonly collection: AppCollection;
  readonly onChange: (change: (collection: AppCollection) => AppCollection) => void;
  readonly onRemove: () => void;
}) {
  const changeField = (id: string, next: AppField): void => {
    onChange((current) => ({ ...current, fields: current.fields.map((field) => (field.id === id ? next : field)) }));
  };
  return (
    <Card as="section">
      <Stack gap="3">
        <TextField
          label={t('ui.apps.dataPanel.collectionName')}
          value={collection.label}
          onChange={(label) => {
            onChange((current) => ({ ...current, label }));
          }}
        />
        {collection.fields.map((field) => (
          <Stack
            key={field.id}
            gap="2"
            role="group"
            aria-label={t('ui.apps.dataPanel.fieldGroup', { name: field.label })}
          >
            <Inline gap="2" align="end">
              <TextField
                label={t('ui.apps.dataPanel.fieldName')}
                value={field.label}
                onChange={(label) => {
                  changeField(field.id, { ...field, label });
                }}
              />
              <Select
                label={t('ui.apps.dataPanel.fieldType')}
                value={field.type}
                options={APP_FIELD_TYPES.map((type) => ({
                  value: type,
                  label: t(`ui.apps.dataPanel.fieldTypes.${type}`),
                }))}
                onChange={(type) => {
                  changeField(field.id, retypeField(field, type));
                }}
              />
            </Inline>
            {field.type === 'choice' ? (
              <TextArea
                label={t('ui.apps.dataPanel.options')}
                rows={3}
                value={(field.options ?? []).join('\n')}
                onChange={(text) => {
                  changeField(field.id, { ...field, options: lines(text) });
                }}
              />
            ) : null}
            <Inline gap="4" align="center">
              <Checkbox
                label={t('ui.apps.dataPanel.required')}
                checked={field.required === true}
                onChange={(required) => {
                  const { required: _required, ...rest } = field;
                  changeField(field.id, required ? { ...rest, required } : rest);
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                icon="trash"
                disabled={collection.fields.length <= 1}
                onClick={() => {
                  onChange((current) => ({
                    ...current,
                    fields: current.fields.filter((candidate) => candidate.id !== field.id),
                  }));
                }}
              >
                {t('ui.apps.dataPanel.removeField')}
              </Button>
            </Inline>
          </Stack>
        ))}
        <Inline gap="2">
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={collection.fields.length >= APP_LIMITS.fieldsPerCollection}
            onClick={() => {
              onChange((current) => ({
                ...current,
                fields: [
                  ...current.fields,
                  {
                    id: freshId(
                      'field',
                      current.fields.map((field) => field.id),
                    ),
                    label: t('ui.apps.dataPanel.newField', { number: current.fields.length + 1 }),
                    type: 'text',
                  },
                ],
              }));
            }}
          >
            {t('ui.apps.dataPanel.addField')}
          </Button>
          <Button variant="danger" size="sm" icon="trash" onClick={onRemove}>
            {t('ui.apps.dataPanel.removeCollection', { name: dataText(collection.label) })}
          </Button>
        </Inline>
      </Stack>
    </Card>
  );
}

function VariableEditor({
  variable,
  onChange,
  onRemove,
}: {
  readonly variable: AppVariable;
  readonly onChange: (next: AppVariable) => void;
  readonly onRemove: () => void;
}) {
  return (
    <Card as="section">
      <Stack gap="3">
        <Inline gap="2" align="end">
          <TextField
            label={t('ui.apps.dataPanel.variableName')}
            value={variable.label}
            onChange={(label) => {
              onChange({ ...variable, label });
            }}
          />
          <Select
            label={t('ui.apps.dataPanel.variableType')}
            value={variable.type}
            options={APP_VARIABLE_TYPES.map((type) => ({
              value: type,
              label: t(`ui.apps.dataPanel.variableTypes.${type}`),
            }))}
            onChange={(type) => {
              onChange(retypeVariable(variable, type));
            }}
          />
        </Inline>
        {variable.type === 'number' ? (
          <Inline gap="2" align="end">
            <NumberField
              label={t('ui.apps.dataPanel.initial')}
              value={variable.initial}
              onChange={(initial) => {
                onChange({ ...variable, initial: initial ?? 0 });
              }}
            />
            <NumberField
              label={t('ui.apps.dataPanel.min')}
              value={variable.min ?? null}
              onChange={(min) => {
                const { min: _min, ...rest } = variable;
                onChange(min === null ? rest : { ...rest, min });
              }}
            />
            <NumberField
              label={t('ui.apps.dataPanel.max')}
              value={variable.max ?? null}
              onChange={(max) => {
                const { max: _max, ...rest } = variable;
                onChange(max === null ? rest : { ...rest, max });
              }}
            />
          </Inline>
        ) : null}
        {variable.type === 'choice' ? (
          <TextArea
            label={t('ui.apps.dataPanel.choiceOptions')}
            description={t('ui.apps.dataPanel.choiceOptionsHint')}
            rows={3}
            value={optionLines(variable.options)}
            onChange={(text) => {
              const options = parseOptions(text, variable.options);
              const initial = options.some((option) => option.id === variable.initial)
                ? variable.initial
                : (options[0]?.id ?? variable.initial);
              onChange({ ...variable, options, initial });
            }}
          />
        ) : null}
        {variable.type === 'toggle' ? (
          <Switch
            label={t('ui.apps.dataPanel.initialOn')}
            checked={variable.initial}
            onChange={(initial) => {
              onChange({ ...variable, initial });
            }}
          />
        ) : null}
        <Inline>
          <Button variant="danger" size="sm" icon="trash" onClick={onRemove}>
            {t('ui.apps.dataPanel.removeVariable', { name: dataText(variable.label) })}
          </Button>
        </Inline>
      </Stack>
    </Card>
  );
}
