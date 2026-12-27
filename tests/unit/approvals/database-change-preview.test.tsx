/**
 * The `database_change` approval preview: its guard, the row's diff lines (changed first) and what the card shows —
 * the operation, the exact statement, and each column now and after Apply — through the app's registry.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DatabaseChangePreview } from '../../../src/api/contract/index.ts';
import { changeLines, isDatabaseChangePreview } from '../../../src/app/approvals/database-change-lines.ts';
import { DatabaseChangeView } from '../../../src/app/approvals/DatabaseChangePreview.tsx';
import { APP_APPROVAL_REGISTRY } from '../../../src/app/approvals/registry.ts';
import { t } from '../../../src/copy/index.ts';
import { DATABASE_CHANGE } from '../../../src/mocks/databases.mock.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

const update = DATABASE_CHANGE.preview;
const insert: DatabaseChangePreview = {
  ...update,
  operation: 'insert',
  statement: `INSERT INTO "public"."users" ("email") VALUES ('ada@example.com')`,
  before: null,
  values: { email: 'ada@example.com', display_name: null },
};
const remove: DatabaseChangePreview = { ...update, operation: 'delete', statement: 'DELETE …', values: null };

describe('isDatabaseChangePreview', () => {
  it('accepts the contract’s shape and refuses anything else (drawn as key-value instead)', () => {
    expect([update, insert, remove].every(isDatabaseChangePreview)).toBe(true);
    expect(isDatabaseChangePreview({ ...update, operation: 'drop' })).toBe(false);
    expect(isDatabaseChangePreview({ ...update, values: { a: { nested: true } } })).toBe(false);
    expect(isDatabaseChangePreview({ ...update, before: { columns: [1], rows: [] } })).toBe(false);
    expect(isDatabaseChangePreview(null)).toBe(false);
  });

  it('is registered for the chat and the approvals center', () => {
    expect(APP_APPROVAL_REGISTRY.previews['database_change']?.accepts(update)).toBe(true);
  });
});

describe('changeLines', () => {
  it('update: every column of the row, the changed one first with its new value', () => {
    const lines = changeLines(update);
    expect(lines[0]).toEqual({
      column: 'display_name',
      before: 'Grace Hopper',
      after: 'Grace B. Hopper',
      changed: true,
    });
    expect(lines.slice(1).map((line) => [line.column, line.changed])).toEqual([
      ['id', false],
      ['email', false],
      ['deleted_at', false],
    ]);
  });

  it('insert: the values written; delete: every column of the row, all going', () => {
    expect(changeLines(insert)).toEqual([
      { column: 'email', after: 'ada@example.com', changed: true },
      { column: 'display_name', after: null, changed: true },
    ]);
    expect(changeLines(remove).map((line) => [line.column, line.before, line.changed])).toEqual([
      ['id', 2, true],
      ['email', 'grace@example.com', true],
      ['display_name', 'Grace Hopper', true],
      ['deleted_at', null, true],
    ]);
  });
});

describe('DatabaseChangeView', () => {
  const renderView = (preview: DatabaseChangePreview) =>
    render(
      <TestProviders services={createTestServices()}>
        <DatabaseChangeView preview={preview} />
      </TestProviders>,
    );

  it('shows the operation, the exact statement and the row now beside after Apply', () => {
    renderView(update);
    expect(screen.getByText(t('databaseChange.operation.update'))).toBeInTheDocument();
    expect(screen.getAllByText(update.statement).length).toBeGreaterThan(0);
    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: t('databaseChange.now') })).toBeInTheDocument();
    const changed = within(table).getAllByRole('row')[1];
    expect(changed).toHaveTextContent('display_name');
    expect(changed).toHaveTextContent('Grace Hopper');
    expect(changed).toHaveTextContent('Grace B. Hopper');
    expect(within(table).getAllByText(t('databaseChange.unchanged')).length).toBe(3);
  });

  it('an insert has no "now" column; a delete marks every value deleted', () => {
    renderView(insert);
    expect(screen.queryByRole('columnheader', { name: t('databaseChange.now') })).not.toBeInTheDocument();
    expect(screen.getByText(t('databaseChange.null'))).toBeInTheDocument();
    cleanup();
    renderView(remove);
    expect(screen.getAllByText(t('databaseChange.deleted'))).toHaveLength(4);
  });
});
