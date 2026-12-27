/** The Databases tab's view logic: cell kinds, the proposal form's request, paging and project links. */
import { describe, expect, it } from 'vitest';
import type { DatabaseTable } from '../../../../src/api/contract/index.ts';
import {
  buildChangeRequest,
  canAddTo,
  cellKind,
  cellText,
  fieldsFromRow,
  linkChanges,
  nextOffset,
  previousOffset,
  rowsRange,
} from '../../../../src/features/databases/logic.ts';

const users: DatabaseTable = {
  schema: 'public',
  name: 'users',
  kind: 'table',
  columns: [
    { name: 'id', type: 'integer', nullable: false, primaryKey: true },
    { name: 'email', type: 'text', nullable: false, primaryKey: false },
    { name: 'active', type: 'boolean', nullable: false, primaryKey: false },
    { name: 'display_name', type: 'text', nullable: true, primaryKey: false },
  ],
};
const columns = users.columns.map((column) => column.name);
const row = [2, 'grace@example.com', true, null] as const;

describe('cellKind', () => {
  it('reads numbers, booleans and text from the engine’s type names', () => {
    expect(
      ['integer', 'INTEGER', 'bigint', 'int4', 'numeric(10,2)', 'double precision', 'REAL', 'serial'].map(cellKind),
    ).toEqual(Array(8).fill('number'));
    expect(['boolean', 'bool'].map(cellKind)).toEqual(['boolean', 'boolean']);
    expect(['text', 'interval', 'point', 'timestamp with time zone', 'varchar(20)', ''].map(cellKind)).toEqual(
      Array(6).fill('text'),
    );
  });
});

describe('cellText', () => {
  it('writes every cell as text, null apart', () => {
    expect([cellText('a'), cellText(3), cellText(false), cellText(null)]).toEqual(['a', '3', 'false', null]);
  });
});

describe('buildChangeRequest', () => {
  const fields = fieldsFromRow(users, columns, row);

  it('update: names the row by its primary key and sends only the changed values, typed by column', () => {
    const result = buildChangeRequest({
      table: users,
      operation: 'update',
      columns,
      row,
      fields: {
        ...fields,
        display_name: { text: 'Grace B. Hopper', isNull: false },
        active: { text: 'false', isNull: false },
      },
      reason: '  name change ',
    });
    expect(result).toEqual({
      ok: true,
      request: {
        table: 'users',
        schema: 'public',
        operation: 'update',
        key: { id: 2 },
        values: { active: false, display_name: 'Grace B. Hopper' },
        reason: 'name change',
      },
    });
  });

  it('update: nothing changed is refused, and so is a number that is not one', () => {
    expect(buildChangeRequest({ table: users, operation: 'update', columns, row, fields, reason: '' })).toEqual({
      ok: false,
      fields: {},
      form: 'noChange',
    });
    expect(
      buildChangeRequest({
        table: users,
        operation: 'update',
        columns,
        row,
        fields: { ...fields, id: { text: 'two', isNull: false } },
        reason: '',
      }),
    ).toEqual({ ok: false, fields: { id: 'number' }, form: null });
  });

  it('update: setting a value to null sends null', () => {
    const result = buildChangeRequest({
      table: { ...users, columns: users.columns.map((c) => (c.name === 'email' ? { ...c, nullable: true } : c)) },
      operation: 'update',
      columns,
      row,
      fields: { ...fields, email: { text: '', isNull: true } },
      reason: '',
    });
    expect(result.ok && result.request.values).toEqual({ email: null });
  });

  it('delete: only the key, no values', () => {
    expect(buildChangeRequest({ table: users, operation: 'delete', columns, row, fields, reason: '' })).toEqual({
      ok: true,
      request: { table: 'users', schema: 'public', operation: 'delete', key: { id: 2 } },
    });
  });

  it('a table without a primary key cannot update or delete a row', () => {
    const view: DatabaseTable = { ...users, columns: users.columns.map((c) => ({ ...c, primaryKey: false })) };
    expect(buildChangeRequest({ table: view, operation: 'delete', columns, row, fields, reason: '' })).toEqual({
      ok: false,
      fields: {},
      form: 'noKey',
    });
  });

  it('insert: the filled fields only, no key; SQLite has no schema; a bad boolean is a field error', () => {
    const sqlite: DatabaseTable = { ...users, schema: null };
    const blank = fieldsFromRow(sqlite, columns, null);
    expect(Object.values(blank).every((field) => field.text === '' && !field.isNull)).toBe(true);
    const result = buildChangeRequest({
      table: sqlite,
      operation: 'insert',
      columns,
      row: null,
      fields: { ...blank, email: { text: 'ada@example.com', isNull: false }, active: { text: 'true', isNull: false } },
      reason: '',
    });
    expect(result).toEqual({
      ok: true,
      request: { table: 'users', operation: 'insert', values: { email: 'ada@example.com', active: true } },
    });
    expect(
      buildChangeRequest({
        table: sqlite,
        operation: 'insert',
        columns,
        row: null,
        fields: { ...blank, active: { text: 'maybe', isNull: false } },
        reason: '',
      }),
    ).toEqual({ ok: false, fields: { active: 'boolean' }, form: null });
    expect(
      buildChangeRequest({ table: sqlite, operation: 'insert', columns, row: null, fields: blank, reason: '' }),
    ).toEqual({ ok: false, fields: {}, form: 'noChange' });
  });
});

describe('paging', () => {
  const page = { offset: 50, limit: 50, rows: Array(50).fill([]), hasMore: true } as const;
  it('says which rows show and where the next and previous pages start', () => {
    expect(rowsRange(page)).toEqual({ from: 51, to: 100 });
    expect(nextOffset(page)).toBe(100);
    expect(previousOffset(page)).toBe(0);
  });
  it('has no next page at the end, no previous one at the start, and an empty page shows no range', () => {
    expect(nextOffset({ ...page, hasMore: false })).toBeNull();
    expect(previousOffset({ ...page, offset: 0 })).toBeNull();
    expect(rowsRange({ ...page, offset: 0, rows: [] })).toBeNull();
  });
});

describe('linkChanges', () => {
  it('links what was added and unlinks what was removed, in order', () => {
    expect(linkChanges(['a', 'b'], ['b', 'c', 'd'])).toEqual({ link: ['c', 'd'], unlink: ['a'] });
    expect(linkChanges(['a'], ['a'])).toEqual({ link: [], unlink: [] });
  });
});

describe('canAddTo', () => {
  it('offers Add on an empty list or when the person manages something in it', () => {
    expect(canAddTo([])).toBe(true);
    expect(canAddTo([{ canManage: false }, { canManage: true }])).toBe(true);
    expect(canAddTo([{ canManage: false }])).toBe(false);
  });
});
