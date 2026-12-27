/**
 * What the bare host renders from `@cuckcode/ui/apps` (the Front Pages entry, C2c.1): the page format's validator and
 * expression language run, then a block page renders in AppView and the builder mounts over it, inside only the two
 * providers the entry exports. It imports only the entry, through the host's `portability:package`; the type import
 * below is erased by the build. Throws when anything a host would rely on is missing or wrong, which the check
 * reports as a `mount` finding.
 */
import { createElement, Fragment, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as entry from 'portability:package';
import type * as AppsEntry from '../../../packages/ui/src/apps.ts';

type Apps = typeof AppsEntry;
const apps = entry as unknown as Apps;

const adapter = {
  locale: 'en',
  direction: 'ltr',
  t: (namespace: string, key: string) => `${namespace}.${key}`,
} as const;

const PAGE: AppsEntry.BlockAppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'sales',
      label: 'Sales',
      fields: [
        { id: 'item', label: 'Item', type: 'text', required: true },
        { id: 'amount', label: 'Amount', type: 'number' },
      ],
    },
  ],
  variables: [{ id: 'rate', label: 'Rate', type: 'number', initial: 4 }],
  blocks: [
    { id: 'title', type: 'heading', text: 'Front page probe' },
    { id: 'total', type: 'stat', label: 'Rate times ten', value: { kind: 'expression', expression: 'rate * 10' } },
    { id: 'rows', type: 'table', collection: 'sales', columns: ['item', 'amount'] },
  ],
};

const RECORDS: AppsEntry.AppViewProps['records'] = {
  sales: {
    status: 'success',
    data: [{ id: 'r1', values: { item: 'Bolts', amount: 12 }, createdAt: '2026-11-13T00:00:00.000Z' }],
  },
};

const VIEW: AppsEntry.AppViewProps = { document: PAGE, label: 'Probe page' as AppsEntry.CopyText, records: RECORDS };

function fail(message: string): never {
  throw new Error(`@cuckcode/ui/apps: ${message}`);
}

/** The contract half: the validator accepts the page and refuses a broken one; an expression parses and evaluates. */
function checkContract(): void {
  if (!apps.validateAppDocument(PAGE).ok) fail('the validator refused a valid page');
  const broken = apps.validateAppDocument({ ...PAGE, blocks: [{ id: 'title', type: 'heading' }] });
  if (broken.ok) fail('the validator accepted a heading with no text');
  if (apps.formatAppIssues(broken.issues).length === 0) fail('a refusal formatted to no text');
  const parsed = apps.parseAppExpression('rate * 10 + 2');
  if (!parsed.ok) fail('the expression language refused "rate * 10 + 2"');
  if (apps.evaluateAppExpression(parsed.node, (name) => (name === 'rate' ? 4 : undefined)) !== 42)
    fail('"rate * 10 + 2" with rate 4 is not 42');
}

function Builder(): ReactNode {
  const history = apps.useAppHistory(PAGE);
  return createElement(apps.AppBuilder, { history, label: 'Editing the probe' as AppsEntry.CopyText });
}

export default function mount(root: HTMLElement): void {
  checkContract();
  const tree = createElement(
    apps.StringsProvider,
    { adapter },
    createElement(apps.UiProvider, {
      children: createElement(
        Fragment,
        null,
        createElement('div', { 'data-probe': 'view' }, createElement(apps.AppView, VIEW)),
        createElement('div', { 'data-probe': 'builder' }, createElement(Builder)),
      ),
    }),
  );
  flushSync(() => {
    createRoot(root).render(tree);
  });
  const view = root.querySelector('[data-probe="view"]')?.textContent ?? '';
  if (!view.includes('Front page probe')) fail('AppView rendered no heading block');
  if (!view.includes('Bolts')) fail('AppView rendered no table record');
  if (!view.includes('40')) fail('the stat block did not show rate * 10 = 40');
  const builder = root.querySelector('[data-probe="builder"]');
  if (builder === null || builder.childElementCount === 0) fail('AppBuilder rendered nothing');
}
