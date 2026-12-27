/**
 * Propose a row change (mount it only while open): a field per column — the primary key fixed on an update, NULL a
 * switch on a nullable column — or, for a delete, the row as it is; then why. Filing never changes the row: it files
 * an approval card (`proposeDatabaseChange`), and the dialog then shows what was filed (the same view the card draws)
 * and says plainly that nothing changes until someone presses Apply.
 */
import { useState } from 'react';
import type {
  DatabaseCell,
  DatabaseChangeOperation,
  DatabaseChangeProposal,
  DatabaseTable,
  LinkedDatabase,
} from '../../../api/contract/index.ts';
import { DatabaseChangeView } from '../../../app/approvals/DatabaseChangePreview.tsx';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Button,
  Callout,
  Checkbox,
  DescriptionList,
  Dialog,
  FormDialog,
  Stack,
  Text,
  TextArea,
  TextField,
  useAnnounce,
  type FormFieldError,
} from '@cuckcode/ui';
import { buildChangeRequest, cellText, fieldsFromRow, type CellField, type CellFields } from '../logic.ts';
import { useDatabasesMutation } from '../use-databases.ts';
import { verbatim } from './verbatim.ts';

export interface ProposeChangeDialogProps {
  readonly database: LinkedDatabase;
  readonly table: DatabaseTable;
  readonly operation: DatabaseChangeOperation;
  /** The page's columns (the row's cells follow them). */
  readonly columns: readonly string[];
  /** The row (update, delete); null for an insert. */
  readonly row: readonly DatabaseCell[] | null;
  readonly onClose: () => void;
}

const PREFIX = 'propose-change';
const fieldId = (column: string) => `${PREFIX}-${column}`;
const FORM_ERROR_ID = `${PREFIX}-reason`;

export function ProposeChangeDialog({ database, table, operation, columns, row, onClose }: ProposeChangeDialogProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const [fields, setFields] = useState<CellFields>(() => fieldsFromRow(table, columns, row));
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState<readonly FormFieldError[]>([]);
  const [filed, setFiled] = useState<DatabaseChangeProposal | null>(null);
  const tableName = table.schema === null ? table.name : `${table.schema}.${table.name}`;
  const file = useDatabasesMutation({
    run: (client, body: Parameters<typeof client.proposeDatabaseChange>[1]) =>
      client.proposeDatabaseChange(database.id, body),
    onSuccess: (proposal) => {
      setFiled(proposal);
      announce(t('databases.propose.filed'));
    },
    failureTitle: 'databases.propose.failed',
  });
  const setField = (column: string, next: Partial<CellField>) => {
    setFields((current) => ({
      ...current,
      [column]: { ...(current[column] ?? { text: '', isNull: false }), ...next },
    }));
  };

  if (filed !== null) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={t('databases.propose.filedTitle')}
        size="lg"
        footer={
          <Button variant="primary" onClick={onClose}>
            {t('databases.propose.done')}
          </Button>
        }
      >
        <Stack gap="4">
          <Callout tone="accent" icon="routeApprovals">
            {t('databases.propose.filed')}
          </Callout>
          <DatabaseChangeView preview={filed.preview} />
        </Stack>
      </Dialog>
    );
  }

  const submit = () => {
    if (file.isPending) return;
    const result = buildChangeRequest({ table, operation, columns, row, fields, reason });
    if (result.ok) {
      setShown([]);
      file.mutate(result.request);
      return;
    }
    const problems: FormFieldError[] = Object.entries(result.fields).map(([column, problem]) => ({
      fieldId: fieldId(column),
      message: problem === 'number' ? t('databases.propose.numberProblem') : t('databases.propose.booleanProblem'),
    }));
    if (result.form !== null) {
      problems.push({
        fieldId: result.form === 'noChange' ? fieldId(table.columns[0]?.name ?? '') : FORM_ERROR_ID,
        message: result.form === 'noKey' ? t('databases.propose.noKey') : t('databases.propose.noChange'),
      });
    }
    setShown(problems);
  };
  const errorOf = (column: string): CopyText | undefined =>
    shown.find((error) => error.fieldId === fieldId(column))?.message;

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(`databases.propose.title.${operation}`, { table: tableName })}
      description={t('databases.propose.description')}
      submitLabel={t('databases.propose.submit')}
      tone={operation === 'delete' ? 'danger' : 'default'}
      onSubmit={submit}
      errors={shown}
      pending={file.isPending}
      size="lg"
    >
      <Stack gap="4">
        {operation === 'delete' ? (
          <Stack gap="2">
            <Text size="sm" weight="semibold">
              {t('databases.propose.deleteRow')}
            </Text>
            <DescriptionList
              layout="properties"
              items={table.columns.map((column) => {
                const index = columns.indexOf(column.name);
                const cell = index < 0 || row === null ? null : (row[index] ?? null);
                const text = cellText(cell);
                return {
                  id: column.name,
                  term: column.name,
                  details: (
                    <Text size="sm" mono tone={text === null ? 'subtle' : 'default'}>
                      {text ?? t('databases.propose.null')}
                    </Text>
                  ),
                };
              })}
            />
          </Stack>
        ) : (
          table.columns.map((column) => {
            const field = fields[column.name] ?? { text: '', isNull: false };
            const fixed = operation === 'update' && column.primaryKey;
            const error = errorOf(column.name);
            return (
              <Stack key={column.name} gap="1">
                <TextField
                  id={fieldId(column.name)}
                  label={verbatim(column.name)}
                  description={
                    column.primaryKey ? t('databases.propose.keyType', { type: column.type }) : verbatim(column.type)
                  }
                  value={field.isNull ? '' : field.text}
                  disabled={fixed || field.isNull}
                  autoComplete="off"
                  onChange={(text) => {
                    setField(column.name, { text });
                  }}
                  {...(error === undefined ? {} : { error })}
                />
                {column.nullable && !fixed ? (
                  <Checkbox
                    label={t('databases.propose.null')}
                    checked={field.isNull}
                    onChange={(isNull) => {
                      setField(column.name, { isNull });
                    }}
                  />
                ) : null}
              </Stack>
            );
          })
        )}
        <TextArea
          id={FORM_ERROR_ID}
          label={t('databases.propose.reason')}
          value={reason}
          onChange={setReason}
          rows={2}
          {...(shown.some((error) => error.fieldId === FORM_ERROR_ID) ? { error: t('databases.propose.noKey') } : {})}
        />
      </Stack>
    </FormDialog>
  );
}
