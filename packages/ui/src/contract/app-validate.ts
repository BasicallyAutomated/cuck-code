/**
 * The app document validator: whether a value is a valid AppDocument (./app-document.ts), and when it is not,
 * every problem with a precise path and a message worded so that the model can repair its own output (the
 * `create_app` / `update_app` repair loop, ./app-tools.ts) and the builder can point at the property:
 *
 *   blocks[2].children[0].collection: unknown collection "expense"; this app's collections: "expenses"
 *
 * Dependency-free and pure (no zod: it also runs on the main thread, in the builder), driven by APP_BLOCK_SPECS so a
 * new block type is checked as soon as its spec exists. A server MUST run the same checks before it stores a
 * document (docs/recipes/connect-app-hosting.md).
 */
import {
  APP_ACTION_KINDS,
  APP_AGGREGATE_OPS,
  APP_BLOCK_SPECS,
  APP_FIELD_TYPES,
  APP_ID_PATTERN,
  APP_LIMITS,
  APP_SCHEMA_VERSION,
  APP_VARIABLE_TYPES,
  CREATED_AT_COLUMN,
  type AppBlockType,
  type AppCollection,
  type AppDocument,
  type AppField,
  type AppFieldType,
  type AppPropEntry,
} from './app-document.ts';
import { namesIn, parseAppExpression } from './app-expression.ts';

/** What kind of problem an issue is (stable: tests and the builder match on it, never on the message). */
export type AppIssueCode =
  | 'wrong_type'
  | 'required'
  | 'unknown_property'
  | 'schema_version'
  | 'unknown_kind'
  | 'unknown_block_type'
  | 'too_long'
  | 'too_many'
  | 'too_few'
  | 'not_allowed'
  | 'out_of_range'
  | 'invalid_id'
  | 'duplicate_id'
  | 'unknown_collection'
  | 'unknown_field'
  | 'wrong_field_type'
  | 'missing_required_field'
  | 'unknown_variable'
  | 'expression'
  | 'too_deep'
  | 'unsafe_url';

/** One problem: where (`blocks[2].title`; empty for the document itself), what, and how to fix it. */
export interface AppIssue {
  readonly path: string;
  readonly code: AppIssueCode;
  readonly message: string;
}

export type AppValidation =
  { readonly ok: true; readonly document: AppDocument } | { readonly ok: false; readonly issues: readonly AppIssue[] };

/** At most this many issues are reported (the first ones, in document order). */
export const MAX_APP_ISSUES = 40;

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const quoted = (values: Iterable<string | number>): string => {
  const list = [...values].map((value) => (typeof value === 'string' ? `"${value}"` : String(value)));
  return list.length === 0 ? '(none)' : list.join(', ');
};

const join = (path: string, key: string | number): string =>
  typeof key === 'number' ? `${path}[${String(key)}]` : path === '' ? key : `${path}.${key}`;

/** What validating one document needs as it walks: the issues so far and the names declared at the top. */
class Checker {
  readonly issues: AppIssue[] = [];
  readonly collections = new Map<string, AppCollection>();
  readonly variables = new Set<string>();
  readonly blockIds = new Set<string>();
  blockCount = 0;

  report(path: string, code: AppIssueCode, message: string): void {
    if (this.issues.length < MAX_APP_ISSUES) this.issues.push({ path, code, message });
  }

  /** `value` must be an object with only `allowed` keys; reports and returns null otherwise. */
  object(value: unknown, path: string, what: string, allowed: readonly string[]): Json | null {
    if (!isRecord(value)) {
      this.report(path, 'wrong_type', `expected ${what} (an object)`);
      return null;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        this.report(
          join(path, key),
          'unknown_property',
          `unknown property "${key}" on ${what}; allowed: ${quoted(allowed)}`,
        );
      }
    }
    return value;
  }

  array(value: unknown, path: string, what: string, limits: { min?: number; max: number }): readonly unknown[] | null {
    if (!Array.isArray(value)) {
      this.report(path, 'wrong_type', `expected ${what} (an array)`);
      return null;
    }
    const min = limits.min ?? 0;
    if (value.length < min) {
      this.report(path, 'too_few', `${what} needs at least ${String(min)} item${min === 1 ? '' : 's'}`);
    }
    if (value.length > limits.max) {
      this.report(
        path,
        'too_many',
        `${what} may have at most ${String(limits.max)} items, has ${String(value.length)}`,
      );
    }
    return value as readonly unknown[];
  }

  text(value: unknown, path: string, max: number, options: { allowEmpty?: boolean } = {}): string | null {
    if (value === undefined) {
      this.report(path, 'required', 'required: a string');
      return null;
    }
    if (typeof value !== 'string') {
      this.report(path, 'wrong_type', `expected a string, got ${typeName(value)}`);
      return null;
    }
    if (!options.allowEmpty && value.trim() === '') this.report(path, 'required', 'must not be empty');
    if (value.length > max) {
      this.report(path, 'too_long', `at most ${String(max)} characters, has ${String(value.length)}`);
    }
    return value;
  }

  id(value: unknown, path: string, taken: Set<string> | null, what: string): string | null {
    if (typeof value !== 'string') {
      this.report(path, value === undefined ? 'required' : 'wrong_type', `${what} id: required, a string`);
      return null;
    }
    if (!APP_ID_PATTERN.test(value)) {
      this.report(
        path,
        'invalid_id',
        `${what} id "${value}" must start with a letter and use only letters, digits, "_" or "-" (at most 40)`,
      );
      return null;
    }
    if (taken !== null) {
      if (taken.has(value))
        this.report(path, 'duplicate_id', `${what} id "${value}" is used twice; ids must be unique`);
      taken.add(value);
    }
    return value;
  }

  boolean(value: unknown, path: string): boolean | null {
    if (typeof value === 'boolean') return value;
    this.report(
      path,
      value === undefined ? 'required' : 'wrong_type',
      `expected true or false, got ${typeName(value)}`,
    );
    return null;
  }

  finite(value: unknown, path: string): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    this.report(path, value === undefined ? 'required' : 'wrong_type', `expected a number, got ${typeName(value)}`);
    return null;
  }

  oneOf<T extends string | number>(value: unknown, path: string, values: readonly T[], what: string): T | null {
    if ((values as readonly unknown[]).includes(value)) return value as T;
    this.report(
      path,
      value === undefined ? 'required' : 'not_allowed',
      `${what} must be one of ${quoted(values)}${value === undefined ? '' : `, got ${describeValue(value)}`}`,
    );
    return null;
  }

  collection(value: unknown, path: string): AppCollection | null {
    if (typeof value !== 'string') {
      this.report(path, value === undefined ? 'required' : 'wrong_type', 'expected a collection id (a string)');
      return null;
    }
    const found = this.collections.get(value);
    if (found === undefined) {
      this.report(
        path,
        'unknown_collection',
        `unknown collection "${value}"; this app's collections: ${quoted(this.collections.keys())}` +
          (this.collections.size === 0 ? ' (declare it in "collections" first)' : ''),
      );
      return null;
    }
    return found;
  }

  field(
    value: unknown,
    path: string,
    collection: AppCollection,
    options: { types?: readonly AppFieldType[]; createdAt?: boolean } = {},
  ): AppField | typeof CREATED_AT_COLUMN | null {
    if (typeof value !== 'string') {
      this.report(path, value === undefined ? 'required' : 'wrong_type', 'expected a field id (a string)');
      return null;
    }
    if (options.createdAt && value === CREATED_AT_COLUMN) return CREATED_AT_COLUMN;
    const field = collection.fields.find((candidate) => candidate.id === value);
    if (field === undefined) {
      const known = collection.fields.map((candidate) => candidate.id);
      this.report(
        path,
        'unknown_field',
        `unknown field "${value}" in collection "${collection.id}"; its fields: ${quoted(
          options.createdAt ? [...known, CREATED_AT_COLUMN] : known,
        )}`,
      );
      return null;
    }
    if (options.types !== undefined && !options.types.includes(field.type)) {
      this.report(
        path,
        'wrong_field_type',
        `field "${value}" is a ${field.type} field; this needs a ${options.types.join(' or ')} field`,
      );
      return null;
    }
    return field;
  }

  expression(value: unknown, path: string): void {
    const source = this.text(value, path, APP_LIMITS.expression);
    if (source === null) return;
    const parsed = parseAppExpression(source);
    if (!parsed.ok) {
      this.report(path, 'expression', `${parsed.error.message} (at character ${String(parsed.error.at + 1)})`);
      return;
    }
    for (const { name, at } of namesIn(parsed.node)) {
      if (!this.variables.has(name)) {
        this.report(
          path,
          'unknown_variable',
          `unknown name "${name}" (at character ${String(at + 1)}); this app's variables: ${quoted(this.variables)}`,
        );
      }
    }
  }

  variable(value: unknown, path: string): void {
    if (typeof value !== 'string') {
      this.report(path, value === undefined ? 'required' : 'wrong_type', 'expected a variable id (a string)');
      return;
    }
    if (!this.variables.has(value)) {
      this.report(
        path,
        'unknown_variable',
        `unknown variable "${value}"; this app's variables: ${quoted(this.variables)}` +
          (this.variables.size === 0 ? ' (declare it in "variables" first)' : ''),
      );
    }
  }
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value === 'object' ? 'an object' : typeof value;
}

function describeValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? JSON.stringify(value) : typeName(value);
}

const FORMAT_KINDS = ['number', 'compact', 'percent', 'duration', 'currency'] as const;

function checkFormat(c: Checker, value: unknown, path: string): void {
  const format = c.object(value, path, 'a number format', ['kind', 'currency']);
  if (format === null) return;
  const kind = c.oneOf(format['kind'], join(path, 'kind'), FORMAT_KINDS, 'kind');
  if (kind === 'currency') {
    const currency = format['currency'];
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
      c.report(join(path, 'currency'), 'not_allowed', 'currency must be an ISO 4217 code in capitals ("USD", "EUR")');
    }
  } else if (format['currency'] !== undefined) {
    c.report(join(path, 'currency'), 'unknown_property', 'currency is only for { "kind": "currency" }');
  }
}

function checkCollections(c: Checker, value: unknown): void {
  if (value === undefined) return;
  const list = c.array(value, 'collections', 'collections', { max: APP_LIMITS.collections });
  if (list === null) return;
  const ids = new Set<string>();
  list.forEach((entry, index) => {
    const path = join('collections', index);
    const collection = c.object(entry, path, 'a collection', ['id', 'label', 'fields']);
    if (collection === null) return;
    const id = c.id(collection['id'], join(path, 'id'), ids, 'collection');
    c.text(collection['label'], join(path, 'label'), APP_LIMITS.label);
    const fields = c.array(collection['fields'], join(path, 'fields'), 'fields', {
      min: 1,
      max: APP_LIMITS.fieldsPerCollection,
    });
    const valid: AppField[] = [];
    const fieldIds = new Set<string>();
    fields?.forEach((fieldValue, fieldIndex) => {
      const fieldPath = join(join(path, 'fields'), fieldIndex);
      const field = c.object(fieldValue, fieldPath, 'a field', ['id', 'label', 'type', 'required', 'options']);
      if (field === null) return;
      const fieldId = c.id(field['id'], join(fieldPath, 'id'), fieldIds, 'field');
      c.text(field['label'], join(fieldPath, 'label'), APP_LIMITS.label);
      const type = c.oneOf(field['type'], join(fieldPath, 'type'), APP_FIELD_TYPES, 'type');
      if (field['required'] !== undefined) c.boolean(field['required'], join(fieldPath, 'required'));
      if (type === 'choice') {
        const options = c.array(field['options'], join(fieldPath, 'options'), 'options', {
          min: 1,
          max: APP_LIMITS.options,
        });
        const seen = new Set<string>();
        options?.forEach((option, optionIndex) => {
          const optionPath = join(join(fieldPath, 'options'), optionIndex);
          const text = c.text(option, optionPath, APP_LIMITS.label);
          if (text !== null && seen.has(text)) c.report(optionPath, 'duplicate_id', `option "${text}" is listed twice`);
          if (text !== null) seen.add(text);
        });
      } else if (field['options'] !== undefined) {
        c.report(join(fieldPath, 'options'), 'not_allowed', 'options are only for a "choice" field');
      }
      if (fieldId !== null && type !== null) {
        valid.push({
          id: fieldId,
          label: typeof field['label'] === 'string' ? field['label'] : '',
          type,
          ...(field['required'] === true ? { required: true } : {}),
        });
      }
    });
    if (id !== null && !c.collections.has(id)) {
      c.collections.set(id, {
        id,
        label: typeof collection['label'] === 'string' ? collection['label'] : '',
        fields: valid,
      });
    }
  });
}

function checkVariables(c: Checker, value: unknown): void {
  if (value === undefined) return;
  const list = c.array(value, 'variables', 'variables', { max: APP_LIMITS.variables });
  if (list === null) return;
  list.forEach((entry, index) => {
    const path = join('variables', index);
    if (!isRecord(entry)) {
      c.report(path, 'wrong_type', 'expected a variable (an object)');
      return;
    }
    const type = c.oneOf(entry['type'], join(path, 'type'), APP_VARIABLE_TYPES, 'type');
    const allowed =
      type === 'number'
        ? ['id', 'label', 'type', 'initial', 'min', 'max', 'step', 'format']
        : type === 'choice'
          ? ['id', 'label', 'type', 'initial', 'options']
          : ['id', 'label', 'type', 'initial'];
    c.object(entry, path, `a ${type ?? 'variable'} variable`, allowed);
    // Declared even when its id repeats, so later references do not add a second issue.
    const id = c.id(entry['id'], join(path, 'id'), null, 'variable');
    if (id !== null) {
      if (c.variables.has(id)) c.report(join(path, 'id'), 'duplicate_id', `variable id "${id}" is used twice`);
      c.variables.add(id);
    }
    c.text(entry['label'], join(path, 'label'), APP_LIMITS.label);
    if (type === 'number') {
      const initial = c.finite(entry['initial'], join(path, 'initial'));
      const bound = (key: 'min' | 'max' | 'step'): number | null =>
        entry[key] === undefined ? null : c.finite(entry[key], join(path, key));
      const min = bound('min');
      const max = bound('max');
      const step = bound('step');
      if (min !== null && max !== null && min > max) c.report(join(path, 'min'), 'out_of_range', 'min is above max');
      if (initial !== null && ((min !== null && initial < min) || (max !== null && initial > max))) {
        c.report(join(path, 'initial'), 'out_of_range', 'initial must be between min and max');
      }
      if (step !== null && step <= 0) c.report(join(path, 'step'), 'out_of_range', 'step must be above 0');
      if (entry['format'] !== undefined) checkFormat(c, entry['format'], join(path, 'format'));
    } else if (type === 'choice') {
      const options = c.array(entry['options'], join(path, 'options'), 'options', { min: 1, max: APP_LIMITS.options });
      const optionIds = new Set<string>();
      options?.forEach((option, optionIndex) => {
        const optionPath = join(join(path, 'options'), optionIndex);
        const record = c.object(option, optionPath, 'a choice option', ['id', 'label', 'value']);
        if (record === null) return;
        c.id(record['id'], join(optionPath, 'id'), optionIds, 'option');
        c.text(record['label'], join(optionPath, 'label'), APP_LIMITS.label);
        c.finite(record['value'], join(optionPath, 'value'));
      });
      if (typeof entry['initial'] !== 'string' || !optionIds.has(entry['initial'])) {
        c.report(join(path, 'initial'), 'not_allowed', `initial must be one of the option ids: ${quoted(optionIds)}`);
      }
    } else if (type === 'toggle') {
      c.boolean(entry['initial'], join(path, 'initial'));
    }
  });
}

function checkMeasure(c: Checker, value: unknown, path: string, collection: AppCollection | null): void {
  const measure = c.object(value, path, 'a measure', ['op', 'field']);
  if (measure === null) return;
  const op = c.oneOf(measure['op'], join(path, 'op'), APP_AGGREGATE_OPS, 'op');
  checkAggregateField(c, op, measure['field'], join(path, 'field'), collection);
}

function checkAggregateField(
  c: Checker,
  op: string | null,
  field: unknown,
  path: string,
  collection: AppCollection | null,
): void {
  if (op === 'count') {
    if (field !== undefined) c.report(path, 'not_allowed', '"count" counts records: leave "field" out');
    return;
  }
  if (op === null) return;
  if (field === undefined) {
    c.report(path, 'required', `"${op}" needs "field": a number field`);
    return;
  }
  if (collection !== null) c.field(field, path, collection, { types: ['number'] });
}

function checkValue(c: Checker, value: unknown, path: string): void {
  if (!isRecord(value)) {
    c.report(path, 'wrong_type', 'expected a value (an object with "kind")');
    return;
  }
  const kind = c.oneOf(value['kind'], join(path, 'kind'), ['aggregate', 'expression'], 'kind');
  if (kind === 'aggregate') {
    c.object(value, path, 'an aggregate value', ['kind', 'collection', 'op', 'field']);
    const collection = c.collection(value['collection'], join(path, 'collection'));
    const op = c.oneOf(value['op'], join(path, 'op'), APP_AGGREGATE_OPS, 'op');
    checkAggregateField(c, op, value['field'], join(path, 'field'), collection);
  } else if (kind === 'expression') {
    c.object(value, path, 'an expression value', ['kind', 'expression']);
    c.expression(value['expression'], join(path, 'expression'));
  }
}

function checkAction(c: Checker, value: unknown, path: string): void {
  if (!isRecord(value)) {
    c.report(path, 'wrong_type', 'expected an action (an object with "kind")');
    return;
  }
  const kind = c.oneOf(value['kind'], join(path, 'kind'), APP_ACTION_KINDS, 'kind');
  switch (kind) {
    case 'addRecord': {
      c.object(value, path, 'an addRecord action', ['kind', 'collection', 'values']);
      const collection = c.collection(value['collection'], join(path, 'collection'));
      const values = c.array(value['values'], join(path, 'values'), 'values', { max: APP_LIMITS.columns });
      const set = new Set<string>();
      values?.forEach((entry, index) => {
        const entryPath = join(join(path, 'values'), index);
        const record = c.object(entry, entryPath, 'a value to set', ['field', 'expression']);
        if (record === null) return;
        if (collection !== null) {
          const field = c.field(record['field'], join(entryPath, 'field'), collection, {
            types: ['number', 'boolean'],
          });
          if (field !== null && field !== CREATED_AT_COLUMN) {
            if (set.has(field.id))
              c.report(join(entryPath, 'field'), 'duplicate_id', `field "${field.id}" is set twice`);
            set.add(field.id);
          }
        }
        c.expression(record['expression'], join(entryPath, 'expression'));
      });
      if (collection !== null && values !== null) {
        const missing = collection.fields.filter((field) => field.required === true && !set.has(field.id));
        if (missing.length > 0) {
          c.report(
            join(path, 'values'),
            'missing_required_field',
            `collection "${collection.id}" requires ${quoted(missing.map((field) => field.id))}: set ` +
              (missing.length === 1 ? 'it' : 'them') +
              ' (a button can set number and boolean fields; use a form for the others)',
          );
        }
      }
      break;
    }
    case 'clearCollection':
      c.object(value, path, 'a clearCollection action', ['kind', 'collection']);
      c.collection(value['collection'], join(path, 'collection'));
      break;
    case 'setVariable':
      c.object(value, path, 'a setVariable action', ['kind', 'variable', 'expression']);
      c.variable(value['variable'], join(path, 'variable'));
      c.expression(value['expression'], join(path, 'expression'));
      break;
    case 'resetVariables':
      c.object(value, path, 'a resetVariables action', ['kind']);
      break;
    case null:
      break;
  }
}

function checkBlocks(c: Checker, value: unknown, path: string, depth: number): void {
  const list = c.array(value, path, 'blocks', { max: APP_LIMITS.blocks });
  list?.forEach((block, index) => {
    checkBlock(c, block, join(path, index), depth);
  });
}

function checkBlock(c: Checker, value: unknown, path: string, depth: number): void {
  c.blockCount += 1;
  if (c.blockCount === APP_LIMITS.blocks + 1) {
    c.report(path, 'too_many', `an app may have at most ${String(APP_LIMITS.blocks)} blocks in all`);
  }
  if (depth > APP_LIMITS.depth) {
    c.report(path, 'too_deep', `blocks may nest at most ${String(APP_LIMITS.depth)} levels deep`);
    return;
  }
  if (!isRecord(value)) {
    c.report(path, 'wrong_type', 'expected a block (an object with "id" and "type")');
    return;
  }
  const type = value['type'];
  if (typeof type !== 'string' || !Object.hasOwn(APP_BLOCK_SPECS, type)) {
    c.report(
      join(path, 'type'),
      type === undefined ? 'required' : 'unknown_block_type',
      `${type === undefined ? 'missing block type' : `unknown block type ${describeValue(type)}`}; block types: ${quoted(
        Object.keys(APP_BLOCK_SPECS),
      )}`,
    );
    return;
  }
  const spec = APP_BLOCK_SPECS[type as AppBlockType];
  const props: Readonly<Record<string, AppPropEntry>> = spec.props;
  c.object(value, path, `a ${type} block`, ['id', 'type', ...Object.keys(props)]);
  c.id(value['id'], join(path, 'id'), c.blockIds, 'block');

  // The block's collection first: its field properties are checked against it.
  const collectionKey = Object.keys(props).find((key) => props[key]?.spec.kind === 'collection');
  const collection = collectionKey === undefined ? null : c.collection(value[collectionKey], join(path, collectionKey));

  for (const [key, entry] of Object.entries(props)) {
    const propValue = value[key];
    const propPath = join(path, key);
    if (propValue === undefined) {
      if (entry.optional !== true) c.report(propPath, 'required', `a ${type} block needs "${key}": ${entry.describe}`);
      continue;
    }
    const { spec: prop } = entry;
    switch (prop.kind) {
      case 'text':
        c.text(propValue, propPath, prop.max);
        break;
      case 'enum':
        c.oneOf(propValue, propPath, prop.values, key);
        break;
      case 'boolean':
        c.boolean(propValue, propPath);
        break;
      case 'imageUrl':
      case 'modelUrl':
        checkImageUrl(c, propValue, propPath);
        break;
      case 'collection':
        break;
      case 'field':
        if (collection !== null) {
          c.field(propValue, propPath, collection, {
            ...(prop.types === undefined ? {} : { types: prop.types }),
            ...(prop.createdAt === true ? { createdAt: true } : {}),
          });
        }
        break;
      case 'fields': {
        const list = c.array(propValue, propPath, key, { min: prop.min, max: APP_LIMITS.columns });
        const seen = new Set<string>();
        list?.forEach((item, index) => {
          if (collection === null) return;
          const field = c.field(
            item,
            join(propPath, index),
            collection,
            prop.createdAt === true ? { createdAt: true } : {},
          );
          const id = field === CREATED_AT_COLUMN ? CREATED_AT_COLUMN : field?.id;
          if (id === undefined) return;
          if (seen.has(id)) c.report(join(propPath, index), 'duplicate_id', `"${id}" is listed twice`);
          seen.add(id);
        });
        if (type === 'form' && collection !== null && list !== null) {
          const missing = collection.fields.filter((field) => field.required === true && !seen.has(field.id));
          if (missing.length > 0) {
            c.report(
              propPath,
              'missing_required_field',
              `collection "${collection.id}" requires ${quoted(missing.map((field) => field.id))}: add ` +
                (missing.length === 1 ? 'it' : 'them') +
                ' to the form',
            );
          }
        }
        break;
      }
      case 'variable':
        c.variable(propValue, propPath);
        break;
      case 'measure':
        checkMeasure(c, propValue, propPath, collection);
        break;
      case 'value':
        checkValue(c, propValue, propPath);
        break;
      case 'action':
        checkAction(c, propValue, propPath);
        break;
      case 'format':
        checkFormat(c, propValue, propPath);
        break;
      case 'children':
        checkBlocks(c, propValue, propPath, depth + 1);
        break;
      case 'tabs': {
        const tabs = c.array(propValue, propPath, 'tabs', { min: 1, max: APP_LIMITS.tabs });
        const tabIds = new Set<string>();
        tabs?.forEach((tab, index) => {
          const tabPath = join(propPath, index);
          const record = c.object(tab, tabPath, 'a tab', ['id', 'label', 'children']);
          if (record === null) return;
          c.id(record['id'], join(tabPath, 'id'), tabIds, 'tab');
          c.text(record['label'], join(tabPath, 'label'), APP_LIMITS.label);
          checkBlocks(c, record['children'], join(tabPath, 'children'), depth + 1);
        });
        break;
      }
    }
  }
}

function checkImageUrl(c: Checker, value: unknown, path: string): void {
  if (typeof value !== 'string') {
    c.report(path, 'wrong_type', 'expected an https URL (a string)');
    return;
  }
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    c.report(path, 'unsafe_url', 'must be an absolute https URL without credentials ("https://…")');
  }
}

/** An https origin (`https://host[:port]`, nothing after it): what a code app may fetch from. */
export function isHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

function checkCode(c: Checker, value: Json): void {
  c.object(value, '', 'a code app document', ['schemaVersion', 'kind', 'html', 'permissions']);
  c.text(value['html'], 'html', APP_LIMITS.html);
  const permissions = c.object(value['permissions'], 'permissions', 'permissions', ['storage', 'ai', 'fetchOrigins']);
  if (permissions === null) return;
  c.boolean(permissions['storage'], 'permissions.storage');
  c.boolean(permissions['ai'], 'permissions.ai');
  const origins = c.array(permissions['fetchOrigins'], 'permissions.fetchOrigins', 'fetch origins', {
    max: APP_LIMITS.fetchOrigins,
  });
  origins?.forEach((origin, index) => {
    const path = join('permissions.fetchOrigins', index);
    if (typeof origin !== 'string' || !isHttpsOrigin(origin)) {
      c.report(path, 'unsafe_url', 'must be an https origin only, like "https://api.example.com" (no path)');
    }
  });
}

/** Checks a value claimed to be an AppDocument: the document, or every problem (at most MAX_APP_ISSUES). */
export function validateAppDocument(value: unknown): AppValidation {
  const c = new Checker();
  if (!isRecord(value)) {
    c.report('', 'wrong_type', 'expected an app document (an object with "schemaVersion", "kind" and its content)');
    return { ok: false, issues: c.issues };
  }
  if (value['schemaVersion'] !== APP_SCHEMA_VERSION) {
    c.report(
      'schemaVersion',
      value['schemaVersion'] === undefined ? 'required' : 'schema_version',
      `"schemaVersion" must be ${String(APP_SCHEMA_VERSION)}`,
    );
  }
  const kind = value['kind'];
  if (kind === 'code') {
    checkCode(c, value);
  } else if (kind === 'blocks') {
    c.object(value, '', 'a block app document', ['schemaVersion', 'kind', 'collections', 'variables', 'blocks']);
    checkCollections(c, value['collections']);
    checkVariables(c, value['variables']);
    if (value['blocks'] === undefined) c.report('blocks', 'required', 'a block app needs "blocks" (an array)');
    else checkBlocks(c, value['blocks'], 'blocks', 1);
  } else {
    c.report('kind', kind === undefined ? 'required' : 'unknown_kind', '"kind" must be "blocks" or "code"');
  }
  return c.issues.length === 0
    ? { ok: true, document: value as unknown as AppDocument }
    : { ok: false, issues: c.issues };
}

/** The issues as lines for the model (a tool result) or a log: `path: message`, one per line. */
export function formatAppIssues(issues: readonly AppIssue[]): string {
  return issues.map((issue) => `${issue.path === '' ? '(document)' : issue.path}: ${issue.message}`).join('\n');
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Whether `value` is a valid value of `field` (null always is: no value). */
export function isAppFieldValue(field: AppField, value: unknown): boolean {
  if (value === null) return true;
  switch (field.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
    case 'choice':
      return typeof value === 'string' && (field.options ?? []).includes(value);
    case 'text':
      return typeof value === 'string' && value.length <= APP_LIMITS.text;
  }
}

/**
 * Checks a record's values against its collection, as a server does before it stores one: every field known, each
 * value of its field's type (`date`: YYYY-MM-DD, `choice`: one of the options, `text`: at most APP_LIMITS.text
 * characters), every required field set. Paths are field ids.
 */
export function validateAppRecord(collection: AppCollection, values: unknown): readonly AppIssue[] {
  const c = new Checker();
  if (!isRecord(values)) {
    c.report('', 'wrong_type', 'expected the values by field id (an object)');
    return c.issues;
  }
  for (const [key, value] of Object.entries(values)) {
    const field = collection.fields.find((candidate) => candidate.id === key);
    if (field === undefined) c.report(key, 'unknown_field', `unknown field "${key}" in collection "${collection.id}"`);
    else if (!isAppFieldValue(field, value))
      c.report(key, 'wrong_type', `not a valid ${field.type} value for "${key}"`);
  }
  for (const field of collection.fields) {
    const value = values[field.id];
    if (field.required === true && (value === undefined || value === null || value === '')) {
      c.report(field.id, 'required', `"${field.id}" is required`);
    }
  }
  return c.issues;
}
