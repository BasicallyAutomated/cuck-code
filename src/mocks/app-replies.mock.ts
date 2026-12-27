/**
 * The mock assistant's app replies (src/api/worker/mock/app-replies.ts): the asks that get one, and the documents
 * its `create_app` calls carry. Three scenarios:
 *  - "make me a habit tracker": a valid app on the first call;
 *  - "a quote calculator": a valid app on the first call (variables, expressions, a button that saves a quote);
 *  - "an expense log": a first call the validator refuses (a misspelt collection, a field that does not exist), the
 *    refusal as the tool result, then a repaired call that is accepted — the repair loop, played for real.
 * The tool results are computed by the contract's own `checkAppToolInput`, so the refusal text is exactly what a
 * real backend would send the model.
 */
import {
  APP_TOOL_NAMES,
  checkAppToolInput,
  type AppDocument,
  type BlockAppDocument,
  type CreateAppToolInput,
  type MessagePart,
} from '../api/contract/index.ts';
import { STREAM_DROPPED, partEvent, sendMessageMutation, streamVariants } from './chat.mock.ts';
import type { MockStreamVariants } from './types.ts';

const HABIT_TRACKER: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'checkins',
      label: 'Check-ins',
      fields: [
        {
          id: 'habit',
          label: 'Habit',
          type: 'choice',
          required: true,
          options: ['Read', 'Exercise', 'Meditate', 'Drink water'],
        },
        { id: 'day', label: 'Day', type: 'date', required: true },
        { id: 'note', label: 'Note', type: 'text' },
      ],
    },
  ],
  blocks: [
    {
      id: 'intro',
      type: 'text',
      text: 'Log a habit each time you do it. The chart shows which ones stick.',
      tone: 'muted',
    },
    {
      id: 'figures',
      type: 'grid',
      columns: 2,
      children: [
        {
          id: 'total',
          type: 'stat',
          label: 'Check-ins',
          value: { kind: 'aggregate', collection: 'checkins', op: 'count' },
        },
        {
          id: 'by-habit',
          type: 'chart',
          chart: 'bar',
          title: 'Check-ins by habit',
          collection: 'checkins',
          groupBy: 'habit',
          measure: { op: 'count' },
        },
      ],
    },
    {
      id: 'views',
      type: 'tabs',
      tabs: [
        {
          id: 'log',
          label: 'Log',
          children: [
            {
              id: 'log-form',
              type: 'form',
              collection: 'checkins',
              fields: ['habit', 'day', 'note'],
              submitLabel: 'Log it',
            },
          ],
        },
        {
          id: 'history',
          label: 'History',
          children: [
            {
              id: 'history-table',
              type: 'table',
              title: 'Every check-in',
              collection: 'checkins',
              columns: ['habit', 'day', 'note'],
              allowDelete: true,
            },
          ],
        },
      ],
    },
  ],
};

const QUOTE_CALCULATOR: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  variables: [
    { id: 'hours', label: 'Hours', type: 'number', initial: 10, min: 0, max: 1000, step: 1 },
    {
      id: 'rate',
      label: 'Hourly rate',
      type: 'number',
      initial: 85,
      min: 0,
      step: 5,
      format: { kind: 'currency', currency: 'USD' },
    },
    { id: 'rush', label: 'Rush job (+25%)', type: 'toggle', initial: false },
    {
      id: 'discount',
      label: 'Discount',
      type: 'choice',
      initial: 'none',
      options: [
        { id: 'none', label: 'None', value: 0 },
        { id: 'friends', label: 'Friends and family (10%)', value: 10 },
        { id: 'nonprofit', label: 'Non-profit (20%)', value: 20 },
      ],
    },
  ],
  collections: [
    {
      id: 'quotes',
      label: 'Saved quotes',
      fields: [
        { id: 'hours', label: 'Hours', type: 'number', required: true },
        { id: 'total', label: 'Total', type: 'number', required: true },
      ],
    },
  ],
  blocks: [
    {
      id: 'inputs',
      type: 'card',
      title: 'The job',
      children: [
        { id: 'in-hours', type: 'input', variable: 'hours' },
        { id: 'in-rate', type: 'input', variable: 'rate' },
        { id: 'in-rush', type: 'input', variable: 'rush' },
        { id: 'in-discount', type: 'input', variable: 'discount' },
      ],
    },
    {
      id: 'figures',
      type: 'grid',
      columns: 2,
      children: [
        {
          id: 'subtotal',
          type: 'stat',
          label: 'Subtotal',
          value: { kind: 'expression', expression: 'hours * rate' },
          format: { kind: 'currency', currency: 'USD' },
        },
        {
          id: 'total',
          type: 'stat',
          label: 'Quote',
          value: {
            kind: 'expression',
            expression: 'round(hours * rate * (1 + rush * 0.25) * (1 - discount / 100), 2)',
          },
          format: { kind: 'currency', currency: 'USD' },
        },
      ],
    },
    {
      id: 'save',
      type: 'button',
      label: 'Save quote',
      tone: 'primary',
      action: {
        kind: 'addRecord',
        collection: 'quotes',
        values: [
          { field: 'hours', expression: 'hours' },
          { field: 'total', expression: 'round(hours * rate * (1 + rush * 0.25) * (1 - discount / 100), 2)' },
        ],
      },
    },
    {
      id: 'saved',
      type: 'table',
      title: 'Saved quotes',
      collection: 'quotes',
      columns: ['hours', 'total', '@createdAt'],
      allowDelete: true,
    },
  ],
};

const EXPENSE_COLLECTIONS: BlockAppDocument['collections'] = [
  {
    id: 'expenses',
    label: 'Expenses',
    fields: [
      { id: 'what', label: 'What', type: 'text', required: true },
      { id: 'amount', label: 'Amount', type: 'number', required: true },
      { id: 'category', label: 'Category', type: 'choice', options: ['Food', 'Travel', 'Home', 'Other'] },
    ],
  },
];

const EXPENSE_BLOCKS: BlockAppDocument['blocks'] = [
  {
    id: 'spent',
    type: 'stat',
    label: 'Spent',
    value: { kind: 'aggregate', collection: 'expenses', op: 'sum', field: 'amount' },
    format: { kind: 'currency', currency: 'USD' },
  },
  {
    id: 'by-category',
    type: 'chart',
    chart: 'donut',
    title: 'Spending by category',
    collection: 'expenses',
    groupBy: 'category',
    measure: { op: 'sum', field: 'amount' },
  },
  {
    id: 'add',
    type: 'form',
    collection: 'expenses',
    fields: ['what', 'amount', 'category'],
    submitLabel: 'Add expense',
  },
  {
    id: 'list',
    type: 'table',
    collection: 'expenses',
    columns: ['what', 'category', 'amount', '@createdAt'],
    allowDelete: true,
  },
];

const EXPENSE_LOG: AppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: EXPENSE_COLLECTIONS,
  blocks: EXPENSE_BLOCKS,
};

/**
 * The expense log as the model first writes it: the chart names a collection that does not exist ("expense") and
 * sums a field that does not ("amout"). Not an AppDocument: it is what the validator refuses.
 */
const EXPENSE_LOG_FIRST_TRY: unknown = {
  ...EXPENSE_LOG,
  blocks: EXPENSE_BLOCKS.map((block) =>
    block.id === 'by-category' && block.type === 'chart'
      ? { ...block, collection: 'expense' }
      : block.id === 'spent' && block.type === 'stat'
        ? { ...block, value: { kind: 'aggregate', collection: 'expenses', op: 'sum', field: 'amout' } }
        : block,
  ),
};

/** One app reply: when it applies, the tool calls it makes (in order, the last accepted), and its words. */
export interface AppReplyScenario {
  readonly ask: RegExp;
  readonly calls: readonly unknown[];
  readonly text: string;
  readonly summary: string;
}

const habitTracker: CreateAppToolInput = {
  title: 'Habit tracker',
  description: 'Log habits as you do them; see which ones stick.',
  document: HABIT_TRACKER,
};

const quoteCalculator: CreateAppToolInput = {
  title: 'Quote calculator',
  description: 'Hours, rate, rush and discount make a quote you can save.',
  document: QUOTE_CALCULATOR,
};

const expenseLog: CreateAppToolInput = {
  title: 'Expense log',
  description: 'What you spent, and on what.',
  document: EXPENSE_LOG,
};

export const APP_REPLIES = {
  habitTracker: {
    ask: /\bhabit tracker\b/i,
    calls: [habitTracker],
    text: 'Here is a habit tracker. Log a habit each time you do it; the chart shows which ones stick. It is open beside our conversation, and saved in Apps.',
    summary: 'A habit tracker: a log form, a history table and a chart by habit.',
  },
  quoteCalculator: {
    ask: /\bquote calculator\b/i,
    calls: [quoteCalculator],
    text: 'Done: a quote calculator. Set the hours, the rate, a rush and a discount, and save the quotes you send.',
    summary: 'A quote calculator with rush and discount, and a list of saved quotes.',
  },
  expenseLog: {
    ask: /\bexpense (?:log|tracker)\b/i,
    calls: [{ ...expenseLog, document: EXPENSE_LOG_FIRST_TRY }, expenseLog],
    text: 'Here is an expense log. My first try named a collection and a field that did not exist; I fixed both, and it is open beside our conversation.',
    summary: 'An expense log: a total, a chart by category, a form and a table.',
  },
} as const satisfies Readonly<Record<string, AppReplyScenario>>;

/** The id the scripts' `app` part and tool results carry until the backend binds the app it created. */
export const APP_REPLY_TEMPLATE_ID = 'app-template-reply';

/** The documents the mock assistant writes (tests check every one validates). */
export const APP_REPLY_DOCUMENTS = {
  habitTracker: HABIT_TRACKER,
  quoteCalculator: QUOTE_CALCULATOR,
  expenseLog: EXPENSE_LOG,
};

/** What an accepted call's tool result says (the backend binds the real id and version). */
export const appToolResultOutput = (appId: string, version: number): string => JSON.stringify({ appId, version });

/** The `tool_call` / `tool_result` parts of a scenario's calls: each result is what checkAppToolInput says. */
export function appReplyToolParts(scenario: AppReplyScenario): MessagePart[] {
  return scenario.calls.flatMap((input, index): MessagePart[] => {
    const id = `call-app-${String(index + 1)}`;
    const check = checkAppToolInput(APP_TOOL_NAMES.create, input);
    return [
      { type: 'tool_call', id, name: APP_TOOL_NAMES.create, input: JSON.stringify(input) },
      {
        type: 'tool_result',
        toolCallId: id,
        output: check.ok ? appToolResultOutput(APP_REPLY_TEMPLATE_ID, 1) : check.resultText,
        isError: !check.ok,
      },
    ];
  });
}

/** The reply's `app` part as the script carries it (the backend binds the app it created). */
export function appPart(scenario: AppReplyScenario): MessagePart {
  const last = scenario.calls.at(-1) as CreateAppToolInput | undefined;
  return {
    type: 'app',
    appId: APP_REPLY_TEMPLATE_ID,
    action: 'created',
    title: last?.title ?? '',
    version: 1,
    summary: scenario.summary,
  };
}

/** The stream of an app reply: the tool calls and their results, the words, then the app. */
export function appReplyStream(scenario: AppReplyScenario): MockStreamVariants {
  const tools = appReplyToolParts(scenario);
  const app = appPart(scenario);
  return streamVariants(scenario.text, {
    accepted: true,
    errorBeforeStart: sendMessageMutation.error,
    midStreamError: STREAM_DROPPED,
    parts: {
      before: tools.map((part, index) => partEvent(index, part)),
      after: [partEvent(tools.length, app)],
      final: (text) => [...tools, { type: 'text', text }, app],
    },
  });
}
