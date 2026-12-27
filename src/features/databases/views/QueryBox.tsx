/**
 * A database's read-only query box (managers only): one read statement, run on Run query, its rows in a grid. The
 * engine refuses anything that is not one read (`validation`): its reason is shown as it is, in plain words, beside
 * the query, so the person sees why and fixes it.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { DatabaseCell, DatabaseRows, LinkedDatabase } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Callout, DataTable, Form, Stack, Text, TextArea, type DataTableColumn } from '@cuckcode/ui';
import { cellText } from '../logic.ts';
import { verbatim } from './verbatim.ts';

const QUERY_FIELD_ID = 'database-query';
/** The most rows a query answers here (the server takes 1 to 500). */
const QUERY_LIMIT = 200;

interface ResultRow {
  readonly id: string;
  readonly cells: readonly DatabaseCell[];
}

function Results({ result }: { readonly result: DatabaseRows }) {
  const t = useCopy();
  const count = result.rows.length;
  const columns: DataTableColumn<ResultRow>[] = result.columns.map((name, index) => ({
    id: `c${String(index)}`,
    header: verbatim(name),
    rowHeader: index === 0,
    cell: (row) => {
      const text = cellText(row.cells[index] ?? null);
      return text === null ? (
        <Text size="sm" tone="subtle" mono>
          {t('databases.rows.null')}
        </Text>
      ) : (
        <Text size="sm" mono truncate={2}>
          {text}
        </Text>
      );
    },
  }));
  return (
    <Stack gap="2">
      <Text size="xs" tone="muted">
        {t(`databases.query.summary.${pluralForm(count) === 'one' ? 'one' : 'other'}`, {
          count: formatCount(count),
          ms: formatCount(result.ms),
        })}
      </Text>
      {count === 0 ? (
        <Text size="sm" tone="subtle">
          {t('databases.query.none')}
        </Text>
      ) : (
        <DataTable<ResultRow>
          label={t('databases.query.results')}
          columns={columns}
          rows={result.rows.map((cells, index) => ({ id: String(index), cells }))}
          getRowId={(row) => row.id}
          maxHeight="lg"
        />
      )}
      {result.hasMore ? (
        <Text size="xs" tone="muted">
          {t('databases.query.more')}
        </Text>
      ) : null}
    </Stack>
  );
}

export function QueryBox({ database }: { readonly database: LinkedDatabase }) {
  const t = useCopy();
  const { api } = useServices();
  const [sql, setSql] = useState('');
  const [missing, setMissing] = useState(false);
  const run = useMutation({
    mutationFn: (text: string) => api.runDatabaseQuery(database.id, { sql: text, limit: QUERY_LIMIT }),
  });
  const refusal = run.error === null ? null : toApiErrorBody(run.error);

  return (
    <Stack gap="4">
      <Form
        label={t('databases.query.label')}
        onSubmit={() => {
          const text = sql.trim();
          setMissing(text === '');
          if (text !== '' && !run.isPending) run.mutate(text);
        }}
        errors={missing ? [{ fieldId: QUERY_FIELD_ID, message: t('databases.query.required') }] : []}
      >
        <Stack gap="3">
          <TextArea
            id={QUERY_FIELD_ID}
            label={t('databases.query.label')}
            description={t('databases.query.hint')}
            value={sql}
            onChange={(value) => {
              setSql(value);
              if (missing && value.trim() !== '') setMissing(false);
            }}
            rows={5}
            mono
            {...(missing ? { error: t('databases.query.required') } : {})}
          />
          <div>
            <Button type="submit" variant="primary" icon="play" loading={run.isPending}>
              {t('databases.query.run')}
            </Button>
          </div>
        </Stack>
      </Form>
      {refusal === null ? null : (
        <Callout tone="danger" title={t('databases.query.refused')}>
          {refusal.code === 'validation' ? refusal.message : t(`errors.code.${refusal.code}`)}
        </Callout>
      )}
      {run.data === undefined || refusal !== null ? null : <Results result={run.data} />}
    </Stack>
  );
}
