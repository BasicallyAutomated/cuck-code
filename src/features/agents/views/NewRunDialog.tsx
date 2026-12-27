/** "Start a background run": the task, an optional name and (with custom assistants) who runs it. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { AgentRun } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { FormDialog, Select, TextArea, TextField, useAnnounce, type FormFieldError } from '@cuckcode/ui';
import { AGENTS_KEYS, assistantsQuery } from '../queries.ts';
import { upsertIn, useAgentMutation } from '../use-agents.ts';

const START_KEY = ['agents', 'runs', 'start'] as const;
const DEFAULT_ASSISTANT = '';

const FIELDS = { prompt: 'agents-run-prompt', title: 'agents-run-title', assistant: 'agents-run-assistant' } as const;

export interface NewRunDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onStarted?: (run: AgentRun) => void;
}

export function NewRunDialog({ open, onOpenChange, onStarted }: NewRunDialogProps) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const [prompt, setPrompt] = useState('');
  const [title, setTitle] = useState('');
  const [assistantId, setAssistantId] = useState(DEFAULT_ASSISTANT);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  // Who runs it: only with custom assistants on, and only while the dialog is open.
  const assistants = useQuery({ ...assistantsQuery(api), enabled: CAPABILITIES.agents.assistants && open });
  const start = useAgentMutation({
    mutationKey: START_KEY,
    run: (client, body: Parameters<typeof api.startAgentRun>[0]) => client.startAgentRun(body),
    failureTitle: 'agents.runs.startFailed',
    onSuccess: (run, _vars, client) => {
      upsertIn(client, AGENTS_KEYS.runs, 'runs', run);
      announce(t('agents.runs.started'));
      setPrompt('');
      setTitle('');
      setAssistantId(DEFAULT_ASSISTANT);
      onOpenChange(false);
      onStarted?.(run);
    },
  });

  const submit = (): void => {
    if (start.isPending) return;
    if (prompt.trim() === '') {
      setErrors([{ fieldId: FIELDS.prompt, message: t('agents.runs.dialog.promptRequired') }]);
      return;
    }
    setErrors([]);
    start.mutate({
      prompt: prompt.trim(),
      ...(title.trim() === '' ? {} : { title: title.trim() }),
      ...(assistantId === DEFAULT_ASSISTANT ? {} : { assistantId }),
    });
  };

  const options = assistants.data?.assistants ?? [];
  const promptError = errors.find((error) => error.fieldId === FIELDS.prompt)?.message;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('agents.runs.dialog.title')}
      description={t('agents.runs.dialog.description')}
      submitLabel={t('agents.runs.dialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={start.isPending}
    >
      <TextArea
        id={FIELDS.prompt}
        label={t('agents.runs.dialog.promptLabel')}
        value={prompt}
        onChange={(value) => {
          setPrompt(value);
          if (promptError !== undefined && value.trim() !== '') setErrors([]);
        }}
        rows={4}
        required
        {...(promptError === undefined ? {} : { error: promptError })}
      />
      <TextField id={FIELDS.title} label={t('agents.runs.dialog.titleLabel')} value={title} onChange={setTitle} />
      {CAPABILITIES.agents.assistants && options.length > 0 ? (
        <Select<string>
          id={FIELDS.assistant}
          label={t('agents.runs.dialog.assistantLabel')}
          value={assistantId}
          onChange={setAssistantId}
          options={[
            { value: DEFAULT_ASSISTANT, label: t('agents.runs.dialog.assistantDefault') },
            // Assistant names are data, shown as given.
            ...options.map((assistant) => ({
              value: assistant.id,
              label: t('agents.data', { value: assistant.name }),
            })),
          ]}
        />
      ) : null}
    </FormDialog>
  );
}
