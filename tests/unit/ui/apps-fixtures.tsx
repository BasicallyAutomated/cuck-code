/**
 * Test fixtures of the app library (packages/ui/src/Apps/*.test.tsx): a small block app over every data feature ("Tasks":
 * a collection, three variables), its records, and TestApp, which renders blocks of it in an AppView with the
 * ConfirmHost a delete or a clear needs. Data, not copy: tests assert what the document says.
 */
import type { ReactNode } from 'react';
import type { AppBlock, AppDataRecord, AppDocument, BlockAppDocument } from '../../../src/api/contract/index.ts';
import { t } from '../../../src/copy/index.ts';
import type { AppViewProps, AsyncState } from '@cuckcode/ui/internal/types.ts';
import { ConfirmHost } from '@cuckcode/ui/internal/ConfirmDialog/ConfirmHost.tsx';
import { AppView } from '@cuckcode/ui/internal/Apps/AppView/AppView.tsx';

export const TASKS: BlockAppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'tasks',
      label: 'Tasks',
      fields: [
        { id: 'title', label: 'Title', type: 'text', required: true },
        { id: 'hours', label: 'Hours', type: 'number' },
        { id: 'done', label: 'Done', type: 'boolean' },
        { id: 'kind', label: 'Kind', type: 'choice', options: ['Bug', 'Feature'] },
        { id: 'due', label: 'Due', type: 'date' },
      ],
    },
  ],
  variables: [
    { id: 'rate', label: 'Rate', type: 'number', initial: 50, min: 0, max: 500, step: 5 },
    { id: 'rush', label: 'Rush', type: 'toggle', initial: false },
    {
      id: 'size',
      label: 'Size',
      type: 'choice',
      initial: 'small',
      options: [
        { id: 'small', label: 'Small', value: 1 },
        { id: 'large', label: 'Large', value: 3 },
      ],
    },
  ],
  blocks: [],
};

export const RECORDS: readonly AppDataRecord[] = [
  {
    id: 'r1',
    values: { title: 'Fix login', hours: 3, done: true, kind: 'Bug', due: '2026-10-01' },
    createdAt: '2026-10-01T09:00:00.000Z',
  },
  {
    id: 'r2',
    values: { title: 'Dark mode', hours: 8, done: false, kind: 'Feature', due: '2026-10-09' },
    createdAt: '2026-10-02T09:00:00.000Z',
  },
  { id: 'r3', values: { title: 'Crash on save', hours: 2, kind: 'Bug' }, createdAt: '2026-10-03T09:00:00.000Z' },
];

/** The Tasks app with these blocks. */
export const withBlocks = (blocks: readonly AppBlock[]): BlockAppDocument => ({ ...TASKS, blocks });

export const loaded = (records: readonly AppDataRecord[] = RECORDS): AsyncState<readonly AppDataRecord[]> => ({
  status: 'success',
  data: records,
});

export interface TestAppProps extends Partial<Omit<AppViewProps, 'document' | 'label'>> {
  readonly blocks?: readonly AppBlock[];
  readonly document?: AppDocument;
  readonly children?: ReactNode;
}

/** An AppView of the Tasks app (or `document`) with its records loaded, unless `records` says otherwise. */
export function TestApp({ blocks = [], document, records, children, ...props }: TestAppProps) {
  return (
    <>
      <AppView
        document={document ?? withBlocks(blocks)}
        label={t('ui.apps.builder.previewLabel')}
        records={records ?? { tasks: loaded() }}
        {...props}
      />
      <ConfirmHost />
      {children}
    </>
  );
}
