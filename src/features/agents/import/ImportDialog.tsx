/**
 * The import dialog (capability `agents.import`): one FormDialog that walks the flow of ./use-import.ts — choose the
 * export file (read on this device, in the import worker), preview and choose its conversations (DataTable with
 * selection, all chosen at first), import them with a progress bar, then the summary with a link to the chat when
 * the chat ships. Everything visual is the library's; this file only wires the flow to it.
 */
import type { ImportedConversation } from '../../../api/contract/index.ts';
import { APP_FEATURES } from '../../../app/features/registry.ts';
import { paths } from '../../../app/route-paths.ts';
import { formatCount, formatDate, pluralForm, useShellLayout } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Callout,
  DataTable,
  FileDropzone,
  FormDialog,
  Link,
  MetaLine,
  ProgressBar,
  Stack,
  Text,
  formatBytes,
  type DataTableColumn,
  type FormFieldError,
} from '@cuckcode/ui';
import {
  IMPORT_MAX_BYTES,
  useImportFlow,
  type ImportFlowOptions,
  type ImportPickFailure,
  type ImportRow,
} from './use-import.ts';

const FILE_FIELD_ID = 'agents-import-file';
const ACCEPT = ['.json', 'application/json'] as const;

/** The chat's route id as a string: the summary links to it only when it ships (APP_FEATURES), never assumes it. */
const CHAT_ROUTE = 'chat' as string;

export interface ImportDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Test hook passed to the flow (the worker read). */
  readonly flow?: ImportFlowOptions;
}

export function ImportDialog({ open, onOpenChange, flow: flowOptions }: ImportDialogProps) {
  const t = useCopy();
  const flow = useImportFlow(flowOptions);
  const { step } = flow;

  const close = (next: boolean): void => {
    if (!next) flow.reset();
    onOpenChange(next);
  };

  const pickMessage = (failure: ImportPickFailure | null): CopyText | null => {
    switch (failure) {
      case null:
        return null;
      case 'no_file':
        return t('agents.import.errors.noFile');
      case 'not_json':
        return t('agents.import.errors.notJson');
      case 'unknown_format':
        return t('agents.import.errors.unknownFormat');
      case 'empty':
        return t('agents.import.errors.empty');
      case 'unreadable':
        return t('agents.import.errors.unreadable');
    }
  };

  const fileError = step.kind === 'pick' ? pickMessage(step.failure) : null;
  const errors: readonly FormFieldError[] = fileError === null ? [] : [{ fieldId: FILE_FIELD_ID, message: fileError }];

  const submitLabel = ((): CopyText => {
    switch (step.kind) {
      case 'pick':
      case 'reading':
        return t('agents.import.dialog.read');
      case 'preview': {
        const count = step.selected.size;
        return count === 1
          ? t('agents.import.dialog.importOne', { count: formatCount(count) })
          : t('agents.import.dialog.importOther', { count: formatCount(count) });
      }
      case 'importing':
      case 'failed':
        return t('agents.import.dialog.importRest');
      case 'done':
        return t('agents.import.dialog.close');
    }
  })();

  const submit = (): void => {
    switch (step.kind) {
      case 'pick':
        flow.read();
        return;
      case 'preview':
      case 'failed':
        flow.start();
        return;
      case 'done':
        close(false);
        return;
      case 'reading':
      case 'importing':
        return;
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title={t('agents.import.dialog.title')}
      {...(step.kind === 'pick' || step.kind === 'reading'
        ? { description: t('agents.import.dialog.pickDescription') }
        : {})}
      submitLabel={submitLabel}
      onSubmit={submit}
      errors={errors}
      pending={step.kind === 'reading' || step.kind === 'importing'}
      size={step.kind === 'preview' ? 'lg' : 'md'}
    >
      {step.kind === 'pick' || step.kind === 'reading' ? (
        <Stack gap="3">
          <FileDropzone
            id={FILE_FIELD_ID}
            label={t('agents.import.file.label')}
            description={t('agents.import.file.description', { max: formatBytes(IMPORT_MAX_BYTES) })}
            accept={ACCEPT}
            maxSize={IMPORT_MAX_BYTES}
            multiple={false}
            {...(fileError === null ? {} : { error: fileError })}
            disabled={step.kind === 'reading'}
            onFiles={(files) => {
              flow.choose(files[0] ?? null);
            }}
          />
          {flow.file === null ? null : (
            <Text size="sm">{t('agents.import.file.chosen', { name: flow.file.name })}</Text>
          )}
          {step.kind === 'reading' ? (
            <ProgressBar label={t('agents.import.file.reading')} value={null} size="sm" />
          ) : null}
        </Stack>
      ) : null}
      {step.kind === 'preview' ? (
        <Stack gap="3">
          <Text size="sm">
            {pluralForm(step.rows.length) === 'one'
              ? t('agents.import.preview.found.one', {
                  count: formatCount(step.rows.length),
                  source: t(`agents.import.sources.${step.source}`),
                })
              : t('agents.import.preview.found.other', {
                  count: formatCount(step.rows.length),
                  source: t(`agents.import.sources.${step.source}`),
                })}
          </Text>
          {step.noneSelected ? <Callout tone="danger">{t('agents.import.errors.noneSelected')}</Callout> : null}
          <PreviewTable rows={step.rows} selected={step.selected} onSelect={flow.setSelected} />
        </Stack>
      ) : null}
      {step.kind === 'importing' || step.kind === 'failed' ? (
        <Stack gap="3">
          <ProgressBar
            label={t('agents.import.progress.label')}
            value={step.done}
            max={step.total}
            valueText={t('agents.import.progress.value', {
              done: formatCount(step.done),
              total: formatCount(step.total),
            })}
          />
          {step.kind === 'failed' ? (
            <Callout tone="danger" title={t('agents.import.failed.title')}>
              <Stack gap="1">
                <Text size="sm">
                  {t('agents.import.failed.description', {
                    done: formatCount(step.done),
                    total: formatCount(step.total),
                  })}
                </Text>
                <Text size="sm" tone="muted">
                  {t(`errors.code.${step.error.code}`)}
                </Text>
              </Stack>
            </Callout>
          ) : null}
        </Stack>
      ) : null}
      {step.kind === 'done' ? (
        <ImportSummary imported={step.imported} skipped={step.skipped} firstId={step.firstId} />
      ) : null}
    </FormDialog>
  );
}

function PreviewTable({
  rows,
  selected,
  onSelect,
}: {
  readonly rows: readonly ImportRow[];
  readonly selected: ReadonlySet<string>;
  readonly onSelect: (selected: ReadonlySet<string>) => void;
}) {
  const t = useCopy();
  const { layout } = useShellLayout();
  const messages = (row: ImportRow): CopyText => {
    const count = row.conversation.messages.length;
    return pluralForm(count) === 'one'
      ? t('agents.import.preview.messageCount.one', { count: formatCount(count) })
      : t('agents.import.preview.messageCount.other', { count: formatCount(count) });
  };
  const title: DataTableColumn<ImportRow> = {
    id: 'title',
    header: t('agents.import.preview.title'),
    cell: (row) => row.conversation.title,
    sortValue: (row) => row.conversation.title,
    rowHeader: true,
  };
  // Phones get one column (the title, its messages and date under it), so nothing scrolls sideways.
  const columns: readonly DataTableColumn<ImportRow>[] =
    layout === 'compact'
      ? [
          {
            ...title,
            cell: (row) => (
              <Stack gap="1">
                <Text size="sm">{row.conversation.title}</Text>
                <MetaLine
                  items={[
                    { id: 'messages', label: messages(row) },
                    { id: 'date', label: dateOf(row.conversation, t('agents.import.preview.noDate')) },
                  ]}
                />
              </Stack>
            ),
          },
        ]
      : [
          title,
          {
            id: 'messages',
            header: t('agents.import.preview.messages'),
            cell: (row) => formatCount(row.conversation.messages.length),
            sortValue: (row) => row.conversation.messages.length,
            align: 'end',
          },
          {
            id: 'date',
            header: t('agents.import.preview.date'),
            cell: (row) => dateOf(row.conversation, t('agents.import.preview.noDate')),
            sortValue: (row) => row.conversation.createdAt ?? '',
          },
        ];
  return (
    <DataTable
      label={t('agents.import.preview.label')}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      maxHeight="md"
      selection={{
        selectedIds: selected,
        onChange: onSelect,
        rowLabel: (row) => t('agents.import.preview.select', { title: row.conversation.title }),
      }}
    />
  );
}

const dateOf = (conversation: ImportedConversation, unknown: CopyText): string =>
  conversation.createdAt === null ? unknown : formatDate(conversation.createdAt);

function ImportSummary({
  imported,
  skipped,
  firstId,
}: {
  readonly imported: number;
  readonly skipped: number;
  readonly firstId: string | null;
}) {
  const t = useCopy();
  const chatShips = APP_FEATURES.routes.some((route) => route.id === CHAT_ROUTE);
  const chatPath = firstId === null ? paths.route('chat') : paths.conversation(firstId);
  return (
    <Stack gap="2" role="status">
      <Text weight="semibold">{t('agents.import.result.title')}</Text>
      <Text size="sm">
        {pluralForm(imported) === 'one'
          ? t('agents.import.result.imported.one', { count: formatCount(imported) })
          : t('agents.import.result.imported.other', { count: formatCount(imported) })}
      </Text>
      {skipped === 0 ? null : (
        <Text size="sm" tone="muted">
          {pluralForm(skipped) === 'one'
            ? t('agents.import.result.skipped.one', { count: formatCount(skipped) })
            : t('agents.import.result.skipped.other', { count: formatCount(skipped) })}
        </Text>
      )}
      {chatShips && imported > 0 ? <Link to={chatPath}>{t('agents.import.result.openChat')}</Link> : null}
    </Stack>
  );
}
