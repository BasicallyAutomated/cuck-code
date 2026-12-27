/**
 * Lab › Models › Best practices (2026-12-13): one note per model, beside the ladder, that an agent starting workers reads
 * (`list_models`, `start_subagent`'s answer). Every change saves at once; an empty list is never sent by an edit, so
 * removing the last note restores the shipped notes, as Restore does.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useId, useState } from 'react';
import {
  MODEL_BEST_PRACTICE_LIMITS,
  type CatalogueModel,
  type ModelBestPractice,
  type ModelBestPractices,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { t as tPlain, useCopy } from '../../../copy/index.ts';
import {
  Badge,
  Button,
  FormDialog,
  Heading,
  Inline,
  ListRow,
  RowList,
  Select,
  Stack,
  StateView,
  Text,
  TextArea,
  useConfirm,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import { runsTasks } from './ladder-edit.ts';

const KEY = ['models', 'best-practices'] as const;
const LIMIT = MODEL_BEST_PRACTICE_LIMITS;
const TEXT_FIELD = 'best-practice-text';

export function BestPracticesSection({ models }: { readonly models: readonly CatalogueModel[] }) {
  const t = useCopy();
  const { api } = useServices();
  const toast = useToast();
  const confirm = useConfirm();
  const client = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.getModelBestPractices({ signal }) });
  /** The note being edited (null: a new one); `opened` remounts the dialog per opening, so its form starts fresh. */
  const [dialog, setDialog] = useState<{ readonly editing: ModelBestPractice | null; readonly opened: number } | null>(
    null,
  );
  const save = useMutation({
    mutationFn: (notes: readonly ModelBestPractice[]) => api.setModelBestPractices({ notes }),
    onSuccess: (saved: ModelBestPractices) => {
      client.setQueryData(KEY, saved);
      setDialog(null);
    },
    onError: (error) => {
      toast.show({
        title: tPlain('aiAccounts.models.bestPractices.saveFailed'),
        description: tPlain(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const { refetch, data } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const notes = data?.notes ?? [];
  const free = models.filter(runsTasks).filter((model) => !notes.some((note) => note.modelId === model.id));
  const full = notes.length >= LIMIT.notes;
  const open = (editing: ModelBestPractice | null): void => {
    setDialog({ editing, opened: (dialog?.opened ?? 0) + 1 });
  };

  return (
    <Stack gap="3">
      <Inline justify="between" align="center" wrap>
        <Heading level={3} size="md">
          {t('aiAccounts.models.bestPractices.title')}
        </Heading>
        <Inline gap="2" align="center" wrap>
          <Text size="sm" tone="muted">
            {t('aiAccounts.models.bestPractices.count', { count: String(notes.length), max: String(LIMIT.notes) })}
          </Text>
          <Text size="sm" tone="muted">
            {data?.custom === true
              ? t('aiAccounts.models.bestPractices.custom')
              : t('aiAccounts.models.bestPractices.shipped')}
          </Text>
          {data?.custom === true ? (
            <Button
              size="md"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => {
                void confirm({
                  title: t('aiAccounts.models.bestPractices.restoreConfirm.title'),
                  description: t('aiAccounts.models.bestPractices.restoreConfirm.description'),
                  confirmLabel: t('aiAccounts.models.bestPractices.restoreConfirm.confirm'),
                  tone: 'danger',
                }).then((yes) => {
                  if (yes) save.mutate([]);
                });
              }}
            >
              {t('aiAccounts.models.bestPractices.restore')}
            </Button>
          ) : null}
          <Button
            size="md"
            variant="primary"
            disabled={save.isPending || data === undefined || free.length === 0 || full}
            onClick={() => {
              open(null);
            }}
          >
            {t('aiAccounts.models.bestPractices.add')}
          </Button>
        </Inline>
      </Inline>
      <Text size="sm" tone="muted">
        {t('aiAccounts.models.bestPractices.description')}
      </Text>
      {full ? (
        <Text size="sm" tone="muted">
          {t('aiAccounts.models.bestPractices.limitReached', { max: String(LIMIT.notes) })}
        </Text>
      ) : null}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.models.bestPractices.title')}
        isEmpty={(value: ModelBestPractices) => value.notes.length === 0}
        empty={{
          icon: 'routeLab',
          title: t('aiAccounts.models.bestPractices.empty.title'),
          description: t('aiAccounts.models.bestPractices.empty.description'),
        }}
        errorTitle={t('aiAccounts.models.errorTitle')}
      >
        {(value: ModelBestPractices) => (
          <RowList label={t('aiAccounts.models.bestPractices.listLabel')}>
            {value.notes.map((note) => (
              <NoteRow
                key={note.modelId}
                note={note}
                model={models.find((model) => model.id === note.modelId)}
                pending={save.isPending}
                onEdit={() => {
                  open(note);
                }}
              />
            ))}
          </RowList>
        )}
      </StateView>
      {dialog === null ? null : (
        <NoteDialog
          key={dialog.opened}
          editing={dialog.editing}
          models={dialog.editing === null ? free : models}
          pending={save.isPending}
          onClose={() => {
            setDialog(null);
          }}
          onSave={(note) => {
            const at = notes.findIndex((old) => old.modelId === dialog.editing?.modelId);
            save.mutate(at < 0 ? [...notes, note] : notes.map((old, index) => (index === at ? note : old)));
          }}
          onRemove={(modelId) => {
            save.mutate(notes.filter((note) => note.modelId !== modelId));
          }}
        />
      )}
    </Stack>
  );
}

function NoteRow(props: {
  readonly note: ModelBestPractice;
  readonly model: CatalogueModel | undefined;
  readonly pending: boolean;
  readonly onEdit: () => void;
}) {
  const t = useCopy();
  const titleId = useId();
  const { model, note } = props;
  return (
    <ListRow
      title={model?.displayName ?? note.modelId}
      titleId={titleId}
      description={note.text}
      badges={
        model === undefined ? (
          <Badge tone="neutral">{t('aiAccounts.models.bestPractices.notInCatalogue')}</Badge>
        ) : (
          <Badge tone="neutral">{t(`aiAccounts.models.tier.${model.tier}`)}</Badge>
        )
      }
      trailing={
        <Button
          variant="ghost"
          size="sm"
          icon="edit"
          disabled={props.pending}
          aria-describedby={titleId}
          onClick={props.onEdit}
        >
          {t('aiAccounts.models.bestPractices.edit')}
        </Button>
      }
    />
  );
}

function NoteDialog(props: {
  readonly editing: ModelBestPractice | null;
  /** The models it may be for (a new note: those without one). */
  readonly models: readonly CatalogueModel[];
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSave: (note: ModelBestPractice) => void;
  readonly onRemove: (modelId: string) => void;
}) {
  const t = useCopy();
  const { editing } = props;
  const [modelId, setModelId] = useState(editing?.modelId ?? props.models[0]?.id ?? '');
  const [text, setText] = useState(editing?.text ?? '');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const length = text.trim().length;
  const tooLong =
    length > LIMIT.textLength
      ? t('aiAccounts.models.bestPractices.dialog.textTooLong', { max: String(LIMIT.textLength) })
      : null;
  const shown = errors.find((error) => error.fieldId === TEXT_FIELD)?.message ?? tooLong;
  const nameOf = (id: string): string => props.models.find((model) => model.id === id)?.displayName ?? id;
  const options =
    editing === null
      ? props.models.map((model) => ({
          value: model.id,
          label: t('aiAccounts.models.bestPractices.dialog.modelOption', {
            model: model.displayName,
            tier: t(`aiAccounts.models.tier.${model.tier}`),
          }),
        }))
      : [{ value: editing.modelId, label: t('aiAccounts.models.ladder.text', { value: nameOf(editing.modelId) }) }];
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
      title={
        editing === null
          ? t('aiAccounts.models.bestPractices.dialog.addTitle')
          : t('aiAccounts.models.bestPractices.dialog.editTitle', { model: nameOf(editing.modelId) })
      }
      description={t('aiAccounts.models.bestPractices.dialog.description')}
      submitLabel={t('aiAccounts.models.bestPractices.dialog.save')}
      errors={errors}
      pending={props.pending}
      onSubmit={() => {
        const found: FormFieldError[] = [];
        if (length === 0)
          found.push({ fieldId: TEXT_FIELD, message: t('aiAccounts.models.bestPractices.dialog.textRequired') });
        else if (tooLong !== null) found.push({ fieldId: TEXT_FIELD, message: tooLong });
        setErrors(found);
        if (found.length === 0 && modelId !== '') props.onSave({ modelId, text: text.trim() });
      }}
    >
      <Select
        label={t('aiAccounts.models.bestPractices.dialog.model')}
        value={modelId}
        options={options}
        disabled={editing !== null}
        onChange={setModelId}
      />
      <TextArea
        id={TEXT_FIELD}
        label={t('aiAccounts.models.bestPractices.dialog.text')}
        description={t('aiAccounts.models.bestPractices.dialog.characters', {
          count: String(length),
          max: String(LIMIT.textLength),
        })}
        value={text}
        onChange={setText}
        rows={5}
        required
        {...(shown === null ? {} : { error: shown })}
      />
      {editing === null ? null : (
        <Button
          variant="danger"
          size="sm"
          disabled={props.pending}
          onClick={() => {
            props.onRemove(editing.modelId);
          }}
        >
          {t('aiAccounts.models.bestPractices.dialog.remove')}
        </Button>
      )}
    </FormDialog>
  );
}
