/**
 * The `database_change` approval preview (backlog database-viewer-and-project-db-linking): a proposed row change to a
 * linked database, filed by the Databases tab or a chat. It shows what Apply runs — the operation, the table, the
 * exact statement — and the row as a diff: each column as it is now beside what it becomes. Everything in it (names,
 * the statement, the cells) is data, shown as text. Registered in ./registry.ts, so the chat, the approvals center
 * and the Databases tab draw it alike; `DatabaseChangeView` is the body on its own (the tab's "filed" confirmation).
 */
import type { DatabaseCell, DatabaseChangePreview as Preview } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { changeLines } from './database-change-lines.ts';
import {
  Badge,
  CodeBlock,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
  type ApprovalPreviewProps,
  type Tone,
} from '@cuckcode/ui';

const OPERATION_TONE: Readonly<Record<Preview['operation'], Tone>> = {
  insert: 'success',
  update: 'warning',
  delete: 'danger',
};

function Cell({ value }: { readonly value: DatabaseCell }) {
  const t = useCopy();
  return value === null ? (
    <Text size="sm" tone="subtle" mono>
      {t('databaseChange.null')}
    </Text>
  ) : (
    <Text size="sm" mono>
      {String(value)}
    </Text>
  );
}

/** The change itself: what, where, the statement and the row's diff. */
export function DatabaseChangeView({ preview }: { readonly preview: Preview }) {
  const t = useCopy();
  const lines = changeLines(preview);
  const missingRow = preview.operation !== 'insert' && (preview.before?.rows.length ?? 0) === 0;
  return (
    <Stack gap="3">
      <Stack gap="1">
        <div>
          <Badge tone={OPERATION_TONE[preview.operation]}>{t(`databaseChange.operation.${preview.operation}`)}</Badge>
        </div>
        <Text size="sm">
          {t('databaseChange.where', {
            table: preview.table,
            database: preview.database,
            engine: t(`databaseChange.engine.${preview.engine}`),
          })}
        </Text>
      </Stack>
      <Stack gap="1">
        <Text size="xs" weight="semibold" tone="muted">
          {t('databaseChange.statement')}
        </Text>
        <CodeBlock language="sql" code={preview.statement}>
          {preview.statement}
        </CodeBlock>
      </Stack>
      {missingRow ? (
        <Text size="sm" tone="warning">
          {t('databaseChange.noRow')}
        </Text>
      ) : null}
      {lines.length === 0 ? null : (
        <Table label={t('databaseChange.changes')}>
          <TableHead>
            <TableRow>
              <TableCell header>{t('databaseChange.column')}</TableCell>
              {preview.operation === 'insert' ? null : <TableCell header>{t('databaseChange.now')}</TableCell>}
              <TableCell header>{t('databaseChange.after')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((line) => (
              <TableRow key={line.column}>
                <TableCell header>
                  <Text size="sm" mono weight={line.changed ? 'semibold' : 'regular'}>
                    {line.column}
                  </Text>
                </TableCell>
                {preview.operation === 'insert' ? null : (
                  <TableCell>{line.before === undefined ? null : <Cell value={line.before} />}</TableCell>
                )}
                <TableCell>
                  {preview.operation === 'delete' ? (
                    <Badge tone="danger">{t('databaseChange.deleted')}</Badge>
                  ) : line.after === undefined ? (
                    <Text size="sm" tone="subtle">
                      {t('databaseChange.unchanged')}
                    </Text>
                  ) : (
                    <Stack gap="1">
                      <Cell value={line.after} />
                      {line.changed && preview.operation === 'update' ? (
                        <div>
                          <Badge tone="warning">{t('databaseChange.changed')}</Badge>
                        </div>
                      ) : null}
                    </Stack>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Stack>
  );
}

/** The registry's component for `database_change` (its data already passed `isDatabaseChangePreview`). */
export function DatabaseChangeApprovalPreview({ data }: ApprovalPreviewProps<Preview>) {
  return <DatabaseChangeView preview={data} />;
}
