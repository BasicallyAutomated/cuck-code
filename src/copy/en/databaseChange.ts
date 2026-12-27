/**
 * Copy of the `database_change` approval preview (src/app/approvals/DatabaseChangePreview.tsx): a proposed row change
 * to a linked database, shown wherever an approval card is (the chat, the approvals center, the Databases tab), so it
 * loads at start (./core.ts). Table and database names, the statement and the cells are data.
 */
export const databaseChange = {
  operation: { insert: 'Insert a row', update: 'Update a row', delete: 'Delete a row' },
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  where: '{table} in {database} ({engine})',
  statement: 'Runs on Apply, exactly as written',
  changes: 'What changes',
  column: 'Column',
  now: 'Now',
  after: 'After Apply',
  unchanged: 'unchanged',
  changed: 'Changes',
  deleted: 'Deleted',
  null: 'NULL',
  noRow: 'The row was not found when this was filed: Apply changes nothing.',
} as const;
