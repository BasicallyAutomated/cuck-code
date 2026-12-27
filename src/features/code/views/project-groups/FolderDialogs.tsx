/**
 * The folder dialogs of the projects home: a folder's name (New folder, Rename…), and Move to folder… (the keyboard,
 * touch and phone way to do what a drag does: a folder, the top level, or a new folder made for the project). A name
 * the person already has (without case) is said under the field, never as a toast.
 */
import { useState } from 'react';
import { CODE_PROJECT_GROUP_NAME_MAX, type CodeProjectGroup } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { FormDialog, RadioGroup, Stack, TextField, type FormFieldError } from '@cuckcode/ui';

const NAME_FIELD = 'code-folder-name';

/** What is wrong with a typed name before it is sent (blank, too long), or null. */
function checkName(name: string, fieldId: string, t: ReturnType<typeof useCopy>): FormFieldError | null {
  const trimmed = name.trim();
  if (trimmed === '') return { fieldId, message: t('code.folders.nameRequired') };
  if (trimmed.length > CODE_PROJECT_GROUP_NAME_MAX) {
    return { fieldId, message: t('code.folders.nameTooLong', { max: CODE_PROJECT_GROUP_NAME_MAX }) };
  }
  return null;
}

/** The field error a refused name earns, or null for another failure (the caller toasts it). */
function nameError(error: unknown, taken: CopyText): FormFieldError | null {
  return toApiErrorBody(error).code === 'conflict' ? { fieldId: NAME_FIELD, message: taken } : null;
}

export function FolderNameDialog({
  title,
  submitLabel,
  initialName = '',
  onClose,
  onSubmit,
  onFailed,
}: {
  readonly title: CopyText;
  readonly submitLabel: CopyText;
  readonly initialName?: string;
  readonly onClose: () => void;
  /** Saves the name; rejects to keep the dialog open. */
  readonly onSubmit: (name: string) => Promise<unknown>;
  /** A failure that is not about the name (a toast). */
  readonly onFailed: (error: unknown) => void;
}) {
  const t = useCopy();
  const [name, setName] = useState(initialName);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [pending, setPending] = useState(false);
  const fieldError = errors.find((error) => error.fieldId === NAME_FIELD)?.message;
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      submitLabel={submitLabel}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        const invalid = checkName(name, NAME_FIELD, t);
        if (invalid !== null) {
          setErrors([invalid]);
          return;
        }
        setErrors([]);
        setPending(true);
        onSubmit(name.trim()).then(
          () => {
            setPending(false);
            onClose();
          },
          (error: unknown) => {
            setPending(false);
            const refused = nameError(error, t('code.folders.nameTaken'));
            if (refused === null) onFailed(error);
            else setErrors([refused]);
          },
        );
      }}
    >
      <TextField
        id={NAME_FIELD}
        label={t('code.folders.name')}
        value={name}
        onChange={(value) => {
          setName(value);
          if (value.trim() !== '') setErrors([]);
        }}
        required
        autoComplete="off"
        {...(fieldError === undefined ? {} : { error: fieldError })}
      />
    </FormDialog>
  );
}

/** The choices of Move to folder… besides the folders themselves (folder ids are never these words). */
const TOP = '__top';
const NEW = '__new';
const NEW_NAME_FIELD = 'code-move-new-folder';

export function MoveToFolderDialog({
  projectName,
  groups,
  currentGroupId,
  onClose,
  onMove,
  onCreateAndMove,
  onFailed,
}: {
  readonly projectName: string;
  readonly groups: readonly CodeProjectGroup[];
  /** The folder it is in now, or null (the top level). */
  readonly currentGroupId: string | null;
  readonly onClose: () => void;
  readonly onMove: (to: CodeProjectGroup | null) => void;
  /** Makes a folder with the project in it; rejects to keep the dialog open. */
  readonly onCreateAndMove: (name: string) => Promise<unknown>;
  readonly onFailed: (error: unknown) => void;
}) {
  const t = useCopy();
  const [choice, setChoice] = useState<string>(currentGroupId ?? TOP);
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [pending, setPending] = useState(false);
  const fieldError = errors.find((error) => error.fieldId === NEW_NAME_FIELD)?.message;
  // A project's and a folder's names are the person's own text.
  const options = [
    { value: TOP, label: t('code.folders.move.none') },
    ...groups.map((group) => ({ value: group.id, label: group.name as CopyText })),
    { value: NEW, label: t('code.folders.move.newFolder') },
  ];
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.folders.move.title', { name: projectName })}
      submitLabel={t('code.folders.move.submit')}
      pending={pending}
      errors={errors}
      onSubmit={() => {
        if (choice !== NEW) {
          onMove(choice === TOP ? null : (groups.find((group) => group.id === choice) ?? null));
          onClose();
          return;
        }
        const invalid = checkName(name, NEW_NAME_FIELD, t);
        if (invalid !== null) {
          setErrors([invalid]);
          return;
        }
        setErrors([]);
        setPending(true);
        onCreateAndMove(name.trim()).then(
          () => {
            setPending(false);
            onClose();
          },
          (error: unknown) => {
            setPending(false);
            if (toApiErrorBody(error).code === 'conflict') {
              setErrors([{ fieldId: NEW_NAME_FIELD, message: t('code.folders.nameTaken') }]);
            } else onFailed(error);
          },
        );
      }}
    >
      <Stack gap="4">
        <RadioGroup
          id="code-move-folder"
          label={t('code.folders.move.field')}
          value={choice}
          onChange={setChoice}
          options={options}
        />
        {choice === NEW ? (
          <TextField
            id={NEW_NAME_FIELD}
            label={t('code.folders.move.newName')}
            value={name}
            onChange={(value) => {
              setName(value);
              if (value.trim() !== '') setErrors([]);
            }}
            required
            autoComplete="off"
            {...(fieldError === undefined ? {} : { error: fieldError })}
          />
        ) : null}
      </Stack>
    </FormDialog>
  );
}
