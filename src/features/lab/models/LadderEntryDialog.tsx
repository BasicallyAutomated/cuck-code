/**
 * Adding or editing one ladder entry (Lab › Models, A2.39): model, effort, id, when to use it, and examples. The
 * fields count against the contract's limits (`MODEL_LADDER_LIMITS`) as they are typed, so nothing the server
 * refuses is sent: a too-long description or example is marked and blocks the save, an empty example is dropped.
 */
import { useState } from 'react';
import {
  MODEL_LADDER_LIMITS,
  type CatalogueModel,
  type ModelEffortLevel,
  type ModelLadderEntry,
} from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Button,
  FormDialog,
  SegmentedControl,
  Select,
  TagInput,
  TextArea,
  TextField,
  type FormFieldError,
} from '@cuckcode/ui';
import { cleanExamples, newEntryId, runsTasks, validEntryId } from './ladder-edit.ts';

const EFFORTS: readonly ModelEffortLevel[] = ['low', 'medium', 'high', 'max'];
const FIELD = { id: 'ladder-entry-id', when: 'ladder-entry-when', examples: 'ladder-entry-examples' } as const;
const LIMIT = MODEL_LADDER_LIMITS;
const tooLong = (example: string): boolean => example.trim().length > LIMIT.exampleLength;

export interface LadderEntryDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The entry being edited and its position, or null to add one. */
  readonly editing: { readonly entry: ModelLadderEntry; readonly index: number } | null;
  readonly entries: readonly ModelLadderEntry[];
  readonly models: readonly CatalogueModel[];
  readonly pending: boolean;
  /** The entry and the 0-based place it goes (the single-pointer alternative to dragging, and the phone's way). */
  readonly onSave: (entry: ModelLadderEntry, position: number) => void;
  readonly onRemove: (id: string) => void;
}

export function LadderEntryDialog(props: LadderEntryDialogProps) {
  const t = useCopy();
  const { editing, entries, open } = props;
  const models = props.models.filter(runsTasks);
  // The form starts from the entry each time the dialog opens: the section remounts it per opening (its `key`).
  const entry = editing?.entry;
  const [modelId, setModelId] = useState(entry?.modelId ?? models[0]?.id ?? '');
  const [effort, setEffort] = useState<ModelEffortLevel>(entry?.effort ?? 'medium');
  const [id, setId] = useState(entry?.id ?? '');
  const [idTouched, setIdTouched] = useState(entry !== undefined);
  const [when, setWhen] = useState(entry?.description ?? '');
  const [examples, setExamples] = useState<readonly string[]>(entry?.examples ?? []);
  const [typing, setTyping] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [position, setPosition] = useState(String(editing?.index ?? entries.length));

  const others = entries.filter((entry) => entry.id !== editing?.entry.id);
  const shownId = idTouched ? id : newEntryId(others, modelId, effort);

  const submit = (): void => {
    const found: FormFieldError[] = [];
    if (!validEntryId(shownId))
      found.push({
        fieldId: FIELD.id,
        message: t('aiAccounts.models.ladder.dialog.idInvalid', { max: String(LIMIT.idLength) }),
      });
    else if (others.some((entry) => entry.id === shownId))
      found.push({ fieldId: FIELD.id, message: t('aiAccounts.models.ladder.dialog.idTaken') });
    if (when.trim() === '')
      found.push({ fieldId: FIELD.when, message: t('aiAccounts.models.ladder.dialog.whenRequired') });
    else if (whenTooLong !== null) found.push({ fieldId: FIELD.when, message: whenTooLong });
    if (examplesTooLong !== null) found.push({ fieldId: FIELD.examples, message: examplesTooLong });
    setErrors(found);
    if (found.length > 0) return;
    const description = when.trim();
    props.onSave({ id: shownId, modelId, effort, description, examples: cleanExamples(examples) }, Number(position));
  };

  // Past a limit the field says so at once; the other problems show when the entry is saved.
  const whenTooLong =
    when.trim().length > LIMIT.descriptionLength
      ? t('aiAccounts.models.ladder.dialog.whenTooLong', { max: String(LIMIT.descriptionLength) })
      : null;
  const examplesTooLong = examples.some(tooLong)
    ? t('aiAccounts.models.ladder.dialog.examplesTooLong', { max: String(LIMIT.exampleLength) })
    : null;
  const live: Readonly<Record<string, CopyText | null>> = {
    [FIELD.when]: whenTooLong,
    [FIELD.examples]: examplesTooLong,
  };
  const errorOf = (fieldId: string) => {
    const message = live[fieldId] ?? errors.find((error) => error.fieldId === fieldId)?.message;
    return message === undefined ? {} : { error: message };
  };
  const count = (n: number, max: number) => ({ count: String(n), max: String(max) });
  return (
    <FormDialog
      open={open}
      onOpenChange={props.onOpenChange}
      title={
        editing === null
          ? t('aiAccounts.models.ladder.dialog.addTitle')
          : t('aiAccounts.models.ladder.dialog.editTitle', { n: String(editing.index + 1) })
      }
      description={t('aiAccounts.models.ladder.dialog.description')}
      submitLabel={t('aiAccounts.models.ladder.dialog.save')}
      onSubmit={submit}
      errors={errors}
      pending={props.pending}
    >
      <Select
        label={t('aiAccounts.models.ladder.dialog.model')}
        value={modelId}
        options={models.map((model) => ({
          value: model.id,
          label: t('aiAccounts.models.ladder.effortLine', {
            model: model.displayName,
            effort: t(`aiAccounts.models.tier.${model.tier}`),
          }),
        }))}
        onChange={setModelId}
      />
      <SegmentedControl
        label={t('aiAccounts.models.ladder.dialog.effort')}
        value={effort}
        options={EFFORTS.map((value) => ({ value, label: t(`aiAccounts.models.ladder.effort.${value}`) }))}
        onChange={setEffort}
      />
      <TextArea
        id={FIELD.when}
        label={t('aiAccounts.models.ladder.dialog.when')}
        value={when}
        onChange={setWhen}
        description={t(
          'aiAccounts.models.ladder.dialog.characters',
          count(when.trim().length, LIMIT.descriptionLength),
        )}
        rows={3}
        required
        {...errorOf(FIELD.when)}
      />
      <TagInput
        id={FIELD.examples}
        label={t('aiAccounts.models.ladder.dialog.examples')}
        description={
          typing.trim() === ''
            ? t('aiAccounts.models.ladder.dialog.examplesHelp', count(examples.length, LIMIT.examples))
            : t('aiAccounts.models.ladder.dialog.examplesTyping', {
                ...count(examples.length, LIMIT.examples),
                length: String(typing.trim().length),
                maxLength: String(LIMIT.exampleLength),
              })
        }
        value={examples}
        onChange={(next) => {
          // An added example leaves the input: its count goes with it (Enter does not report the emptied input).
          setExamples(next);
          setTyping('');
        }}
        onQueryChange={setTyping}
        max={LIMIT.examples}
        formatValue={(example) => ({
          label: example,
          detail: t('aiAccounts.models.ladder.dialog.exampleCount', count(example.trim().length, LIMIT.exampleLength)),
        })}
        validate={(example) =>
          tooLong(example)
            ? t('aiAccounts.models.ladder.dialog.exampleTooLong', { max: String(LIMIT.exampleLength) })
            : null
        }
        {...errorOf(FIELD.examples)}
        split={(value) => value.split(/[,\n]/).map((part) => part.trimStart())}
      />
      <Select
        label={t('aiAccounts.models.ladder.dialog.position')}
        description={t('aiAccounts.models.ladder.dialog.positionHelp')}
        value={position}
        options={Array.from({ length: others.length + 1 }, (_, index) => ({
          value: String(index),
          label: t('aiAccounts.models.ladder.position', { n: String(index + 1) }),
        }))}
        onChange={setPosition}
      />
      <TextField
        id={FIELD.id}
        label={t('aiAccounts.models.ladder.dialog.id')}
        description={t('aiAccounts.models.ladder.dialog.idHelp')}
        value={shownId}
        onChange={(value) => {
          setIdTouched(true);
          setId(value.trim().toLowerCase());
        }}
        {...errorOf(FIELD.id)}
      />
      {editing === null ? null : (
        <Button
          variant="danger"
          size="sm"
          disabled={props.pending}
          onClick={() => {
            props.onRemove(editing.entry.id);
          }}
        >
          {t('aiAccounts.models.ladder.dialog.remove')}
        </Button>
      )}
    </FormDialog>
  );
}
