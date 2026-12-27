/** Create or edit a saved prompt: title, text, and whether it is shared by link. Mount it only while open. */
import { useState } from 'react';
import type { PromptInput, SavedPrompt } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { FormDialog, Switch, TextArea, TextField, useAnnounce, type FormFieldError } from '@cuckcode/ui';
import { AGENTS_KEYS } from '../queries.ts';
import { useAgentMutation } from '../use-agents.ts';

const SAVE_KEY = ['agents', 'prompts', 'save'] as const;
const FIELDS = { title: 'agents-prompt-title', body: 'agents-prompt-body' } as const;

export interface PromptDialogProps {
  readonly prompt: SavedPrompt | null;
  readonly onClose: () => void;
}

export function PromptDialog({ prompt, onClose }: PromptDialogProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const [title, setTitle] = useState(prompt?.title ?? '');
  const [body, setBody] = useState(prompt?.body ?? '');
  const [shared, setShared] = useState(prompt?.visibility === 'shared');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const save = useAgentMutation({
    mutationKey: SAVE_KEY,
    run: (client, input: PromptInput) =>
      prompt === null ? client.createPrompt(input) : client.updatePrompt(prompt.id, input),
    failureTitle: prompt === null ? 'agents.common.createFailed' : 'agents.common.saveFailed',
    onSuccess: (saved, _vars, client) => {
      // The server lists the most recently changed first.
      client.setQueryData<{ readonly prompts: readonly SavedPrompt[] }>(AGENTS_KEYS.prompts, (data) =>
        data === undefined ? data : { prompts: [saved, ...data.prompts.filter((item) => item.id !== saved.id)] },
      );
      announce(t('agents.common.saved', { name: saved.title }));
      onClose();
    },
  });

  const submit = (): void => {
    if (save.isPending) return;
    const found: FormFieldError[] = [];
    if (title.trim() === '') found.push({ fieldId: FIELDS.title, message: t('agents.prompts.dialog.titleRequired') });
    if (body.trim() === '') found.push({ fieldId: FIELDS.body, message: t('agents.prompts.dialog.bodyRequired') });
    setErrors(found);
    if (found.length > 0) return;
    save.mutate({ title: title.trim(), body, visibility: shared ? 'shared' : 'private' });
  };

  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const clear = (id: string, value: string): void => {
    if (value.trim() !== '') setErrors((current) => current.filter((error) => error.fieldId !== id));
  };
  const titleError = errorOf(FIELDS.title);
  const bodyError = errorOf(FIELDS.body);

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        prompt === null
          ? t('agents.prompts.dialog.createTitle')
          : t('agents.prompts.dialog.editTitle', { name: prompt.title })
      }
      submitLabel={prompt === null ? t('agents.prompts.dialog.create') : t('agents.common.save')}
      onSubmit={submit}
      errors={errors}
      pending={save.isPending}
      size="lg"
    >
      <TextField
        id={FIELDS.title}
        label={t('agents.prompts.dialog.titleLabel')}
        value={title}
        onChange={(value) => {
          setTitle(value);
          clear(FIELDS.title, value);
        }}
        required
        autoComplete="off"
        {...(titleError === undefined ? {} : { error: titleError })}
      />
      <TextArea
        id={FIELDS.body}
        label={t('agents.prompts.dialog.bodyLabel')}
        value={body}
        onChange={(value) => {
          setBody(value);
          clear(FIELDS.body, value);
        }}
        rows={6}
        required
        {...(bodyError === undefined ? {} : { error: bodyError })}
      />
      <Switch
        label={t('agents.prompts.dialog.sharedLabel')}
        description={t('agents.prompts.dialog.sharedDescription')}
        checked={shared}
        onChange={setShared}
      />
    </FormDialog>
  );
}
