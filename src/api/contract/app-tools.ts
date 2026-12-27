/**
 * The tools the model creates and changes apps with, and the repair loop around them. The backend gives the model
 * APP_TOOLS (names, descriptions, JSON Schemas derived from APP_BLOCK_SPECS), and for every call:
 *
 *  1. `checkAppToolInput(name, input)`: the JSON Schema shapes what the model writes, the validator
 *     (./app-validate.ts) decides; a refusal comes back with `resultText`, the issues one per line;
 *  2. a refused call is answered with a `tool_result` part marked `isError`, holding `resultText`, and the model
 *     tries again (at most APP_TOOL_MAX_ATTEMPTS calls per reply);
 *  3. an accepted call creates the app (or a new version of it) and the reply carries an `app` message part.
 *
 * The mock assistant plays this loop for real (src/api/worker/mock/app-replies.ts), including a reply whose first
 * call is refused and repaired. Backend checklist: docs/recipes/connect-app-hosting.md.
 */
import {
  APP_ACTION_KINDS,
  APP_AGGREGATE_OPS,
  APP_BLOCK_SPECS,
  APP_FIELD_TYPES,
  APP_ID_PATTERN,
  APP_LIMITS,
  APP_SCHEMA_VERSION,
  type AppDocument,
  type AppPropSpec,
} from './app-document.ts';
import { formatAppIssues, validateAppDocument, type AppIssue } from './app-validate.ts';

/** A JSON Schema (2020-12) object, as plain data. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** The names the model calls the tools by. */
export const APP_TOOL_NAMES = { create: 'create_app', update: 'update_app' } as const;
export type AppToolName = (typeof APP_TOOL_NAMES)[keyof typeof APP_TOOL_NAMES];

/** Calls of the app tools one reply may make (a refused call, then up to two repairs). */
export const APP_TOOL_MAX_ATTEMPTS = 3;

export interface CreateAppToolInput {
  readonly title: string;
  readonly description?: string;
  readonly document: AppDocument;
}

export interface UpdateAppToolInput {
  readonly appId: string;
  /** What changed, one line ("Added a monthly total"): the version's summary. */
  readonly summary: string;
  readonly document: AppDocument;
}

/** One tool as most model APIs take it (map `inputSchema` to the provider's field, e.g. `input_schema`). */
export interface AppToolDefinition {
  readonly name: AppToolName;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

const ID = { type: 'string', pattern: APP_ID_PATTERN.source } as const;
const LABEL = { type: 'string', minLength: 1, maxLength: APP_LIMITS.label } as const;

function propSchema(spec: AppPropSpec, describe: string, defs: string): JsonSchema {
  const base = { description: describe };
  const ref = (name: string): JsonSchema => ({ $ref: `${defs}/${name}` });
  switch (spec.kind) {
    case 'text':
      return { ...base, type: 'string', minLength: 1, maxLength: spec.max };
    case 'enum':
      return { ...base, enum: spec.values };
    case 'boolean':
      return { ...base, type: 'boolean' };
    case 'imageUrl':
    case 'modelUrl':
      return { ...base, type: 'string', format: 'uri', pattern: '^https://' };
    case 'collection':
    case 'field':
    case 'variable':
      return { ...base, type: 'string' };
    case 'fields':
      return { ...base, type: 'array', items: { type: 'string' }, minItems: spec.min, maxItems: APP_LIMITS.columns };
    case 'measure':
      return { ...base, ...ref('measure') };
    case 'value':
      return { ...base, ...ref('value') };
    case 'action':
      return { ...base, ...ref('action') };
    case 'format':
      return { ...base, ...ref('format') };
    case 'children':
      return { ...base, type: 'array', items: ref('block') };
    case 'tabs':
      return {
        ...base,
        type: 'array',
        minItems: 1,
        maxItems: APP_LIMITS.tabs,
        items: {
          type: 'object',
          required: ['id', 'label', 'children'],
          additionalProperties: false,
          properties: { id: ID, label: LABEL, children: { type: 'array', items: ref('block') } },
        },
      };
  }
}

const object = (properties: JsonSchema, required: readonly string[]): JsonSchema => ({
  type: 'object',
  required,
  additionalProperties: false,
  properties,
});

/**
 * The JSON Schema of an AppDocument, derived from the spec table (the validator still has the last word).
 * `defs`: where its `$defs` are reached from, when it is embedded in another document (OpenAPI: a JSON pointer to
 * the schema's own `$defs` there); embedded, it also leaves out the `$schema` dialect line.
 */
export function appDocumentJsonSchema(options: { readonly defs?: string } = {}): JsonSchema {
  const defs = options.defs ?? '#/$defs';
  const ref = (name: string): JsonSchema => ({ $ref: `${defs}/${name}` });
  const blocks = Object.entries(APP_BLOCK_SPECS).map(([type, spec]) => {
    const props: Readonly<
      Record<string, { readonly spec: AppPropSpec; readonly optional?: true; readonly describe: string }>
    > = spec.props;
    return {
      description: spec.describe,
      ...object(
        {
          id: { ...ID, description: 'Unique among the blocks of the app.' },
          type: { const: type },
          ...Object.fromEntries(
            Object.entries(props).map(([key, entry]) => [key, propSchema(entry.spec, entry.describe, defs)]),
          ),
        },
        ['id', 'type', ...Object.entries(props).flatMap(([key, entry]) => (entry.optional === true ? [] : [key]))],
      ),
    };
  });
  const format = {
    oneOf: [
      object({ kind: { enum: ['number', 'compact', 'percent', 'duration'] } }, ['kind']),
      object({ kind: { const: 'currency' }, currency: { type: 'string', pattern: '^[A-Z]{3}$' } }, [
        'kind',
        'currency',
      ]),
    ],
  };
  return {
    ...(options.defs === undefined ? { $schema: 'https://json-schema.org/draft/2020-12/schema' } : {}),
    title: 'AppDocument',
    description:
      'An app: "blocks" (preset blocks over its own collections and number variables) or "code" (sandboxed HTML).',
    oneOf: [
      object(
        {
          schemaVersion: { const: APP_SCHEMA_VERSION },
          kind: { const: 'blocks' },
          collections: { type: 'array', maxItems: APP_LIMITS.collections, items: ref('collection') },
          variables: { type: 'array', maxItems: APP_LIMITS.variables, items: ref('variable') },
          blocks: { type: 'array', items: ref('block') },
        },
        ['schemaVersion', 'kind', 'blocks'],
      ),
      object(
        {
          schemaVersion: { const: APP_SCHEMA_VERSION },
          kind: { const: 'code' },
          html: { type: 'string', minLength: 1, maxLength: APP_LIMITS.html },
          permissions: object(
            {
              storage: { type: 'boolean' },
              ai: { type: 'boolean' },
              fetchOrigins: {
                type: 'array',
                maxItems: APP_LIMITS.fetchOrigins,
                items: { type: 'string', pattern: '^https://[^/]+$' },
              },
            },
            ['storage', 'ai', 'fetchOrigins'],
          ),
        },
        ['schemaVersion', 'kind', 'html', 'permissions'],
      ),
    ],
    $defs: {
      block: { oneOf: blocks },
      collection: object(
        {
          id: ID,
          label: LABEL,
          fields: {
            type: 'array',
            minItems: 1,
            maxItems: APP_LIMITS.fieldsPerCollection,
            items: object(
              {
                id: ID,
                label: LABEL,
                type: { enum: APP_FIELD_TYPES },
                required: { type: 'boolean' },
                options: { type: 'array', maxItems: APP_LIMITS.options, items: LABEL },
              },
              ['id', 'label', 'type'],
            ),
          },
        },
        ['id', 'label', 'fields'],
      ),
      variable: {
        oneOf: [
          object(
            {
              id: ID,
              label: LABEL,
              type: { const: 'number' },
              initial: { type: 'number' },
              min: { type: 'number' },
              max: { type: 'number' },
              step: { type: 'number', exclusiveMinimum: 0 },
              format: ref('format'),
            },
            ['id', 'label', 'type', 'initial'],
          ),
          object(
            {
              id: ID,
              label: LABEL,
              type: { const: 'choice' },
              initial: { type: 'string', description: 'An option id.' },
              options: {
                type: 'array',
                minItems: 1,
                maxItems: APP_LIMITS.options,
                items: object({ id: ID, label: LABEL, value: { type: 'number' } }, ['id', 'label', 'value']),
              },
            },
            ['id', 'label', 'type', 'initial', 'options'],
          ),
          object({ id: ID, label: LABEL, type: { const: 'toggle' }, initial: { type: 'boolean' } }, [
            'id',
            'label',
            'type',
            'initial',
          ]),
        ],
      },
      measure: object({ op: { enum: APP_AGGREGATE_OPS }, field: { type: 'string' } }, ['op']),
      value: {
        oneOf: [
          object(
            {
              kind: { const: 'aggregate' },
              collection: { type: 'string' },
              op: { enum: APP_AGGREGATE_OPS },
              field: { type: 'string' },
            },
            ['kind', 'collection', 'op'],
          ),
          object({ kind: { const: 'expression' }, expression: { type: 'string', maxLength: APP_LIMITS.expression } }, [
            'kind',
            'expression',
          ]),
        ],
      },
      action: {
        description: `One of: ${APP_ACTION_KINDS.join(', ')}.`,
        oneOf: [
          object(
            {
              kind: { const: 'addRecord' },
              collection: { type: 'string' },
              values: {
                type: 'array',
                items: object({ field: { type: 'string' }, expression: { type: 'string' } }, ['field', 'expression']),
              },
            },
            ['kind', 'collection', 'values'],
          ),
          object({ kind: { const: 'clearCollection' }, collection: { type: 'string' } }, ['kind', 'collection']),
          object({ kind: { const: 'setVariable' }, variable: { type: 'string' }, expression: { type: 'string' } }, [
            'kind',
            'variable',
            'expression',
          ]),
          object({ kind: { const: 'resetVariables' } }, ['kind']),
        ],
      },
      format,
    },
  };
}

const TOOL_GUIDE =
  'Prefer a "blocks" app. Declare every collection and variable you reference; give every block a unique id. ' +
  'Expressions are arithmetic over variable ids (+ - * / %, comparisons, min, max, round, floor, ceil, abs, if). ' +
  'A refused call answers with one problem per line ("path: message"): fix exactly those and call again.';

/** What the backend gives the model. */
export function appToolDefinitions(): readonly AppToolDefinition[] {
  const document = {
    ...appDocumentJsonSchema({ defs: '#/properties/document/$defs' }),
    description: 'The whole app document.',
  };
  return [
    {
      name: APP_TOOL_NAMES.create,
      description: `Create a small app the person can use right away (a tracker, a calculator, a form). ${TOOL_GUIDE}`,
      inputSchema: {
        ...object(
          {
            title: LABEL,
            description: { type: 'string', maxLength: APP_LIMITS.text },
            document,
          },
          ['title', 'document'],
        ),
      },
    },
    {
      name: APP_TOOL_NAMES.update,
      description: `Replace an existing app's document with a changed one (a new version). ${TOOL_GUIDE}`,
      inputSchema: object({ appId: { type: 'string' }, summary: LABEL, document }, ['appId', 'summary', 'document']),
    },
  ];
}

export type AppToolCheck =
  | { readonly ok: true; readonly tool: 'create_app'; readonly input: CreateAppToolInput }
  | { readonly ok: true; readonly tool: 'update_app'; readonly input: UpdateAppToolInput }
  | { readonly ok: false; readonly issues: readonly AppIssue[]; readonly resultText: string };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function refuse(issues: readonly AppIssue[]): AppToolCheck {
  return {
    ok: false,
    issues,
    resultText: `The app was not saved: ${String(issues.length)} problem${issues.length === 1 ? '' : 's'}. Fix ${
      issues.length === 1 ? 'it' : 'them'
    } and call the tool again.\n${formatAppIssues(issues)}`,
  };
}

/** Step 1 of the repair loop: the call's input, or the issues and the tool result text that sends it back. */
export function checkAppToolInput(name: string, input: unknown): AppToolCheck {
  if (name !== APP_TOOL_NAMES.create && name !== APP_TOOL_NAMES.update) {
    return refuse([{ path: '', code: 'not_allowed', message: `unknown tool "${name}"` }]);
  }
  if (!isRecord(input)) return refuse([{ path: '', code: 'wrong_type', message: 'expected an object' }]);
  const issues: AppIssue[] = [];
  const text = (key: string, max: number, optional = false): void => {
    const value = input[key];
    if (value === undefined && optional) return;
    if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
      issues.push({
        path: key,
        code: 'required',
        message: `"${key}" must be a non-empty string of at most ${String(max)} characters`,
      });
    }
  };
  const allowed =
    name === APP_TOOL_NAMES.create ? ['title', 'description', 'document'] : ['appId', 'summary', 'document'];
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) {
      issues.push({
        path: key,
        code: 'unknown_property',
        message: `unknown property "${key}"; allowed: ${allowed.join(', ')}`,
      });
    }
  }
  if (name === APP_TOOL_NAMES.create) {
    text('title', APP_LIMITS.label);
    text('description', APP_LIMITS.text, true);
  } else {
    text('appId', 200);
    text('summary', APP_LIMITS.label);
  }
  const validation = validateAppDocument(input['document']);
  if (!validation.ok) {
    for (const issue of validation.issues) {
      issues.push({ ...issue, path: issue.path === '' ? 'document' : `document.${issue.path}` });
    }
  }
  if (issues.length > 0 || !validation.ok) return refuse(issues);
  return name === APP_TOOL_NAMES.create
    ? { ok: true, tool: name, input: input as unknown as CreateAppToolInput }
    : { ok: true, tool: name, input: input as unknown as UpdateAppToolInput };
}
