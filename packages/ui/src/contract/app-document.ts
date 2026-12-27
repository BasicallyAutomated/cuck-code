/**
 * The app document (schema version 1): what an app IS, whoever made it (a person in the builder, the assistant
 * through the `create_app` / `update_app` tools). Not a feature's API: core contract types the apps API, the
 * `app` message part, the UI library's renderer (packages/ui/src/Apps) and the mock all share, so removing the Apps tab
 * leaves them in place.
 *
 * Two kinds:
 *  - `blocks` (the default, safe): a tree of preset blocks (APP_BLOCK_SPECS) over the app's own data collections
 *    and number variables. Rendered by the UI library, so an app is always on-brand and accessible; nothing in it
 *    runs code. Text is data, shown as-is.
 *  - `code` (capability `apps.code`, default off): an HTML document run in a sandboxed frame on a separate
 *    user-content origin, talking to the app only through a permission-checked message bridge (`permissions`).
 *
 * The spec table below is the single source of a block's shape: the validator (./app-validate.ts), the JSON Schema
 * the model is given (./app-tools.ts, also in docs/openapi.json) and the builder's properties panel all derive
 * from it. Add a block type: docs/recipes/add-a-block-type.md.
 */
import type { MetricFormat } from './app-contract.generated.ts';

/** The schema version this client reads and writes. A document with another one is refused by the validator. */
export const APP_SCHEMA_VERSION = 1;

/** What a server enforces and the validator checks (counts are per document unless they say otherwise). */
export const APP_LIMITS = {
  /** Blocks in the whole tree. */
  blocks: 200,
  /** Nesting of layout blocks (a block at the top is depth 1). */
  depth: 5,
  /** Characters of a text block. */
  text: 2_000,
  /** Characters of a label, a title, a heading. */
  label: 120,
  collections: 10,
  fieldsPerCollection: 20,
  variables: 20,
  /** Options of a choice field or variable. */
  options: 20,
  tabs: 8,
  /** Columns of a table, fields of a form. */
  columns: 12,
  /** Characters of an arithmetic expression. */
  expression: 300,
  /** Characters of a code app's HTML. */
  html: 200_000,
  /** Origins a code app may fetch through the proxy. */
  fetchOrigins: 10,
} as const;

/** Ids of blocks, collections, fields, variables, options and tabs: a letter, then letters, digits, `_` or `-`. */
export const APP_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

/** A table column (or list line) that is not a field: when the record was added. */
export const CREATED_AT_COLUMN = '@createdAt';

// ── data ──────────────────────────────────────────────────────────────────────────────────────────

export type AppFieldType = 'text' | 'number' | 'date' | 'boolean' | 'choice';
export const APP_FIELD_TYPES = [
  'text',
  'number',
  'date',
  'boolean',
  'choice',
] as const satisfies readonly AppFieldType[];

/** One field of a collection. `date` values are `YYYY-MM-DD`; `choice` values are one of `options`. */
export interface AppField {
  readonly id: string;
  readonly label: string;
  readonly type: AppFieldType;
  /** A record must have a value (forms ask for it; `addRecord` must set it). */
  readonly required?: boolean;
  /** `choice` only: the values offered, in order. */
  readonly options?: readonly string[];
}

/** One of the app's own data collections (records live on the server, per app, within the quotas). */
export interface AppCollection {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly AppField[];
}

/** A value a record holds for one field (`null`: none). */
export type AppFieldValue = string | number | boolean | null;

/** A choice of a `choice` variable: what it shows and the number it stands for in expressions. */
export interface AppChoiceOption {
  readonly id: string;
  readonly label: string;
  readonly value: number;
}

/**
 * A number the person sets while using the app (an `input` block shows it), read by expressions. Every variable is a
 * number in expressions: a `toggle` is 1 or 0, a `choice` its option's `value`.
 */
export type AppVariable =
  | {
      readonly id: string;
      readonly label: string;
      readonly type: 'number';
      readonly initial: number;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
      readonly format?: MetricFormat;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly type: 'choice';
      /** An option id. */
      readonly initial: string;
      readonly options: readonly AppChoiceOption[];
    }
  | { readonly id: string; readonly label: string; readonly type: 'toggle'; readonly initial: boolean };

export type AppVariableType = AppVariable['type'];
export const APP_VARIABLE_TYPES = ['number', 'choice', 'toggle'] as const satisfies readonly AppVariableType[];

export type AppAggregateOp = 'count' | 'sum' | 'avg' | 'min' | 'max';
export const APP_AGGREGATE_OPS = ['count', 'sum', 'avg', 'min', 'max'] as const satisfies readonly AppAggregateOp[];

/** What a chart measures per group: how many records, or a number field summed, averaged… (`field` unless count). */
export interface AppMeasure {
  readonly op: AppAggregateOp;
  readonly field?: string;
}

/** What a stat shows: an aggregate of a collection, or an arithmetic expression over the variables. */
export type AppValue =
  | { readonly kind: 'aggregate'; readonly collection: string; readonly op: AppAggregateOp; readonly field?: string }
  | { readonly kind: 'expression'; readonly expression: string };

/** One field `addRecord` sets: the expression's number (a `boolean` field: non-zero is true). */
export interface AppActionValue {
  readonly field: string;
  readonly expression: string;
}

/** What a button does. `clearCollection` asks first. */
export type AppAction =
  | { readonly kind: 'addRecord'; readonly collection: string; readonly values: readonly AppActionValue[] }
  | { readonly kind: 'clearCollection'; readonly collection: string }
  | { readonly kind: 'setVariable'; readonly variable: string; readonly expression: string }
  | { readonly kind: 'resetVariables' };

export type AppActionKind = AppAction['kind'];
export const APP_ACTION_KINDS = [
  'addRecord',
  'clearCollection',
  'setVariable',
  'resetVariables',
] as const satisfies readonly AppActionKind[];

// ── blocks ────────────────────────────────────────────────────────────────────────────────────────

export interface AppHeadingBlock {
  readonly id: string;
  readonly type: 'heading';
  readonly text: string;
  /** 2 (default) or 3: the page's h1 is the app's title. */
  readonly level?: 2 | 3;
}

export interface AppTextBlock {
  readonly id: string;
  readonly type: 'text';
  /** Plain text; blank lines separate paragraphs. */
  readonly text: string;
  readonly tone?: 'default' | 'muted';
}

export interface AppImageBlock {
  readonly id: string;
  readonly type: 'image';
  /** An https URL: it loads through the media proxy (raster images only). */
  readonly src: string;
  readonly alt: string;
}

export interface AppFormBlock {
  readonly id: string;
  readonly type: 'form';
  /** The collection a submit adds a record to. */
  readonly collection: string;
  /** The fields asked for, in order (every required field of the collection must be among them). */
  readonly fields: readonly string[];
  readonly submitLabel: string;
  readonly title?: string;
}

export interface AppInputBlock {
  readonly id: string;
  readonly type: 'input';
  /** The variable it sets (its label, limits and format come from the variable). */
  readonly variable: string;
}

export interface AppTableBlock {
  readonly id: string;
  readonly type: 'table';
  readonly collection: string;
  /** Field ids (or CREATED_AT_COLUMN), in order. */
  readonly columns: readonly string[];
  readonly title?: string;
  /** Each row gets a Delete action (people who can edit the app). */
  readonly allowDelete?: boolean;
}

export interface AppListBlock {
  readonly id: string;
  readonly type: 'list';
  readonly collection: string;
  /** The field each item's main line shows. */
  readonly primary: string;
  /** The field (or CREATED_AT_COLUMN) its second line shows. */
  readonly secondary?: string;
  readonly title?: string;
  readonly allowDelete?: boolean;
}

export interface AppChartBlock {
  readonly id: string;
  readonly type: 'chart';
  readonly chart: 'bar' | 'line' | 'donut';
  readonly title: string;
  readonly collection: string;
  /** The field whose values are the groups (text, choice, date or boolean). */
  readonly groupBy: string;
  readonly measure: AppMeasure;
}

export interface AppStatBlock {
  readonly id: string;
  readonly type: 'stat';
  readonly label: string;
  readonly value: AppValue;
  readonly format?: MetricFormat;
}

export interface AppButtonBlock {
  readonly id: string;
  readonly type: 'button';
  readonly label: string;
  readonly action: AppAction;
  readonly tone?: 'primary' | 'secondary' | 'danger';
}

export interface AppGridBlock {
  readonly id: string;
  readonly type: 'grid';
  /** Columns on wide screens; phones show one. */
  readonly columns: 1 | 2 | 3 | 4;
  readonly children: readonly AppBlock[];
}

export interface AppTab {
  readonly id: string;
  readonly label: string;
  readonly children: readonly AppBlock[];
}

export interface AppTabsBlock {
  readonly id: string;
  readonly type: 'tabs';
  readonly tabs: readonly AppTab[];
}

export interface AppCardBlock {
  readonly id: string;
  readonly type: 'card';
  readonly title?: string;
  readonly children: readonly AppBlock[];
}

/**
 * A 3D model (glTF 2.0, binary or self-contained JSON) the person can turn, zoom and reset (capability
 * `threeD.appsBlock`; off, the block renders nothing).
 */
export interface AppModelBlock {
  readonly id: string;
  readonly type: 'model';
  /** An https URL of a .glb or .gltf file: it loads through the model proxy (`fetchModel`). */
  readonly url: string;
  /** What the model shows, for people who cannot see it. */
  readonly alt: string;
}

/** Every block of the preset library. A new one: docs/recipes/add-a-block-type.md. */
export type AppBlock =
  | AppHeadingBlock
  | AppTextBlock
  | AppImageBlock
  | AppFormBlock
  | AppInputBlock
  | AppTableBlock
  | AppListBlock
  | AppChartBlock
  | AppStatBlock
  | AppButtonBlock
  | AppGridBlock
  | AppTabsBlock
  | AppCardBlock
  | AppModelBlock;

export type AppBlockType = AppBlock['type'];

// ── documents ─────────────────────────────────────────────────────────────────────────────────────

/** A block app: blocks over its own collections and variables. */
export interface BlockAppDocument {
  readonly schemaVersion: typeof APP_SCHEMA_VERSION;
  readonly kind: 'blocks';
  readonly collections?: readonly AppCollection[];
  readonly variables?: readonly AppVariable[];
  readonly blocks: readonly AppBlock[];
}

/**
 * What a code app may ask the bridge for (anything else is refused): its own key-value storage, a question to the
 * assistant, and fetches through the backend proxy to these https origins only.
 */
export interface AppPermissions {
  readonly storage: boolean;
  readonly ai: boolean;
  readonly fetchOrigins: readonly string[];
}

/** A code app (capability `apps.code`): HTML (with its scripts) run in the sandbox, never in the app itself. */
export interface CodeAppDocument {
  readonly schemaVersion: typeof APP_SCHEMA_VERSION;
  readonly kind: 'code';
  readonly html: string;
  readonly permissions: AppPermissions;
}

export type AppDocument = BlockAppDocument | CodeAppDocument;
export type AppKind = AppDocument['kind'];

// ── the block spec table ──────────────────────────────────────────────────────────────────────────

/**
 * How one property of a block is checked, described to the model and edited in the builder:
 *  - `text`: free text up to `max` characters (`multiline`: a text area in the builder);
 *  - `enum`: one of `values`;
 *  - `boolean`;
 *  - `imageUrl`: an absolute https URL; `modelUrl`: the same, of a glTF model;
 *  - `collection`: the id of one of the app's collections;
 *  - `field` / `fields`: one / a list of field ids of the collection named by the block's `collection` property
 *    (`types` narrows them; `createdAt` also allows CREATED_AT_COLUMN);
 *  - `variable`: the id of one of the app's variables;
 *  - `measure`, `value`, `action`, `format`: the structured shapes above;
 *  - `children`: child blocks; `tabs`: AppTab[].
 */
export type AppPropSpec =
  | { readonly kind: 'text'; readonly max: number; readonly multiline?: true }
  | { readonly kind: 'enum'; readonly values: readonly (string | number)[] }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'imageUrl' }
  | { readonly kind: 'modelUrl' }
  | { readonly kind: 'collection' }
  | { readonly kind: 'field'; readonly types?: readonly AppFieldType[]; readonly createdAt?: true }
  | { readonly kind: 'fields'; readonly min: number; readonly createdAt?: true }
  | { readonly kind: 'variable' }
  | { readonly kind: 'measure' }
  | { readonly kind: 'value' }
  | { readonly kind: 'action' }
  | { readonly kind: 'format' }
  | { readonly kind: 'children' }
  | { readonly kind: 'tabs' };

export type AppPropKind = AppPropSpec['kind'];

/** One property: its spec, whether it may be left out, and one line for the model (and the builder's hint). */
export interface AppPropEntry {
  readonly spec: AppPropSpec;
  readonly optional?: true;
  readonly describe: string;
}

/** One block type: what it is for, and its properties (besides `id` and `type`). */
export interface AppBlockSpec {
  readonly describe: string;
  /** Holds other blocks (`children` or `tabs`). */
  readonly container: boolean;
  readonly props: Readonly<Record<string, AppPropEntry>>;
}

const LABEL = { kind: 'text', max: APP_LIMITS.label } as const;

/**
 * THE block library: every block type, its properties and their rules. The validator, the model's JSON Schema and
 * the builder's properties panel read it; the UI library's block registry (packages/ui/src/Apps) renders each type.
 */
export const APP_BLOCK_SPECS = {
  heading: {
    describe: 'A section heading.',
    container: false,
    props: {
      text: { spec: LABEL, describe: 'The heading text.' },
      level: { spec: { kind: 'enum', values: [2, 3] }, optional: true, describe: '2 (a section, default) or 3.' },
    },
  },
  text: {
    describe: 'A paragraph or more of plain text (blank lines separate paragraphs).',
    container: false,
    props: {
      text: { spec: { kind: 'text', max: APP_LIMITS.text, multiline: true }, describe: 'The text.' },
      tone: { spec: { kind: 'enum', values: ['default', 'muted'] }, optional: true, describe: 'muted: secondary.' },
    },
  },
  image: {
    describe: 'A picture from an https URL (loaded through the media proxy).',
    container: false,
    props: {
      src: { spec: { kind: 'imageUrl' }, describe: 'An absolute https URL of a raster image.' },
      alt: { spec: LABEL, describe: 'What the picture shows, for people who cannot see it.' },
    },
  },
  form: {
    describe: 'A form whose submit adds a record to a collection.',
    container: false,
    props: {
      collection: { spec: { kind: 'collection' }, describe: 'The collection it adds to.' },
      fields: {
        spec: { kind: 'fields', min: 1 },
        describe: 'The fields it asks for, in order; must include every required field.',
      },
      submitLabel: { spec: LABEL, describe: 'The submit button, a verb ("Add expense").' },
      title: { spec: LABEL, optional: true, describe: 'A heading above the form.' },
    },
  },
  input: {
    describe: 'A control that sets a variable (number field, choice or switch, by the variable type).',
    container: false,
    props: { variable: { spec: { kind: 'variable' }, describe: 'The variable it sets.' } },
  },
  table: {
    describe: 'The records of a collection as a table.',
    container: false,
    props: {
      collection: { spec: { kind: 'collection' }, describe: 'The collection it shows.' },
      columns: {
        spec: { kind: 'fields', min: 1, createdAt: true },
        describe: `Field ids in order; "${CREATED_AT_COLUMN}" is when the record was added.`,
      },
      title: { spec: LABEL, optional: true, describe: 'Names the table.' },
      allowDelete: { spec: { kind: 'boolean' }, optional: true, describe: 'A Delete action on each row.' },
    },
  },
  list: {
    describe: 'The records of a collection as a simple list.',
    container: false,
    props: {
      collection: { spec: { kind: 'collection' }, describe: 'The collection it shows.' },
      primary: { spec: { kind: 'field' }, describe: 'The field each item shows first.' },
      secondary: {
        spec: { kind: 'field', createdAt: true },
        optional: true,
        describe: `The field on each item's second line (or "${CREATED_AT_COLUMN}").`,
      },
      title: { spec: LABEL, optional: true, describe: 'Names the list.' },
      allowDelete: { spec: { kind: 'boolean' }, optional: true, describe: 'A Delete action on each item.' },
    },
  },
  chart: {
    describe: 'A chart of a collection: records grouped by a field, counted or measured.',
    container: false,
    props: {
      chart: { spec: { kind: 'enum', values: ['bar', 'line', 'donut'] }, describe: 'The kind of chart.' },
      title: { spec: LABEL, describe: 'What the chart shows.' },
      collection: { spec: { kind: 'collection' }, describe: 'The collection it charts.' },
      groupBy: {
        spec: { kind: 'field', types: ['text', 'choice', 'date', 'boolean'] },
        describe: 'The field whose values are the groups.',
      },
      measure: {
        spec: { kind: 'measure' },
        describe: '{ "op": "count" } or { "op": "sum" | "avg" | "min" | "max", "field": <number field> }.',
      },
    },
  },
  stat: {
    describe: 'One headline number: an aggregate of a collection, or an expression over the variables.',
    container: false,
    props: {
      label: { spec: LABEL, describe: 'What the number is.' },
      value: {
        spec: { kind: 'value' },
        describe:
          '{ "kind": "aggregate", "collection", "op", "field"? } or { "kind": "expression", "expression": "hours * rate" }.',
      },
      format: {
        spec: { kind: 'format' },
        optional: true,
        describe:
          '{ "kind": "number" | "compact" | "percent" | "duration" } or { "kind": "currency", "currency": "USD" }.',
      },
    },
  },
  button: {
    describe: 'A button that runs one action.',
    container: false,
    props: {
      label: { spec: LABEL, describe: 'The button, a verb ("Save quote").' },
      action: {
        spec: { kind: 'action' },
        describe:
          'addRecord { collection, values: [{ field, expression }] }, clearCollection { collection }, ' +
          'setVariable { variable, expression } or resetVariables {}.',
      },
      tone: {
        spec: { kind: 'enum', values: ['primary', 'secondary', 'danger'] },
        optional: true,
        describe: 'primary: the one main action; danger: destructive.',
      },
    },
  },
  grid: {
    describe: 'Blocks side by side in columns (one column on phones).',
    container: true,
    props: {
      columns: { spec: { kind: 'enum', values: [1, 2, 3, 4] }, describe: 'Columns on wide screens.' },
      children: { spec: { kind: 'children' }, describe: 'The blocks in it.' },
    },
  },
  tabs: {
    describe: 'Blocks on tabs, one tab showing at a time.',
    container: true,
    props: { tabs: { spec: { kind: 'tabs' }, describe: '[{ "id", "label", "children": [blocks] }], 1 to 8.' } },
  },
  card: {
    describe: 'Blocks grouped on a card.',
    container: true,
    props: {
      title: { spec: LABEL, optional: true, describe: 'The card heading.' },
      children: { spec: { kind: 'children' }, describe: 'The blocks in it.' },
    },
  },
  model: {
    describe: 'A 3D model (glTF/GLB) from an https URL, loaded through the model proxy; turn, zoom and reset it.',
    container: false,
    props: {
      url: { spec: { kind: 'modelUrl' }, describe: 'An absolute https URL of a .glb or a self-contained .gltf file.' },
      alt: { spec: LABEL, describe: 'What the model shows, for people who cannot see it.' },
    },
  },
} as const satisfies Readonly<Record<AppBlockType, AppBlockSpec>>;

export const APP_BLOCK_TYPES = Object.keys(APP_BLOCK_SPECS) as AppBlockType[];

/** The child blocks a block holds directly (a tabs block: every tab's), in order. */
export function childBlocksOf(block: AppBlock): readonly AppBlock[] {
  if (block.type === 'tabs') return block.tabs.flatMap((tab) => tab.children);
  return 'children' in block ? block.children : [];
}

/** Every block of a tree, depth first. */
export function* walkBlocks(blocks: readonly AppBlock[]): Generator<AppBlock> {
  for (const block of blocks) {
    yield block;
    yield* walkBlocks(childBlocksOf(block));
  }
}
