/**
 * Create or edit a custom assistant: name, description, instructions, default model and, where those tabs' views
 * ship, the tools it may use and the knowledge bases it searches. Mount it only while open (its fields start from
 * the assistant).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Assistant, AssistantInput } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { Combobox, FormDialog, Select, TextArea, TextField, useAnnounce, type FormFieldError } from '@cuckcode/ui';
import { AGENTS_KEYS, knowledgeBasesQuery, modelsQuery, toolsQuery } from '../queries.ts';
import { upsertIn, useAgentMutation } from '../use-agents.ts';

const SAVE_KEY = ['agents', 'assistants', 'save'] as const;
const DEFAULT_MODEL = '';

const FIELDS = {
  name: 'agents-assistant-name',
  description: 'agents-assistant-description',
  instructions: 'agents-assistant-instructions',
  model: 'agents-assistant-model',
  tools: 'agents-assistant-tools',
  knowledge: 'agents-assistant-knowledge',
} as const;

export interface AssistantDialogProps {
  /** The assistant to edit; null creates one. */
  readonly assistant: Assistant | null;
  readonly onClose: () => void;
}

export function AssistantDialog({ assistant, onClose }: AssistantDialogProps) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const [name, setName] = useState(assistant?.name ?? '');
  const [description, setDescription] = useState(assistant?.description ?? '');
  const [instructions, setInstructions] = useState(assistant?.instructions ?? '');
  const [modelId, setModelId] = useState(assistant?.modelId ?? DEFAULT_MODEL);
  const [toolIds, setToolIds] = useState<readonly string[]>(assistant?.toolIds ?? []);
  const [knowledgeIds, setKnowledgeIds] = useState<readonly string[]>(assistant?.knowledgeBaseIds ?? []);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const models = useQuery(modelsQuery(api));
  const tools = useQuery({ ...toolsQuery(api), enabled: CAPABILITIES.agents.tools });
  const knowledge = useQuery({ ...knowledgeBasesQuery(api), enabled: CAPABILITIES.agents.knowledge });

  const save = useAgentMutation({
    mutationKey: SAVE_KEY,
    run: (client, body: AssistantInput) =>
      assistant === null ? client.createAssistant(body) : client.updateAssistant(assistant.id, body),
    failureTitle: assistant === null ? 'agents.common.createFailed' : 'agents.common.saveFailed',
    onSuccess: (saved, _vars, client) => {
      upsertIn(client, AGENTS_KEYS.assistants, 'assistants', saved, 'end');
      announce(t('agents.common.saved', { name: saved.name }));
      onClose();
    },
  });

  const submit = (): void => {
    if (save.isPending) return;
    if (name.trim() === '') {
      setErrors([{ fieldId: FIELDS.name, message: t('agents.common.nameRequired') }]);
      return;
    }
    setErrors([]);
    save.mutate({
      name: name.trim(),
      description: description.trim(),
      instructions,
      modelId: modelId === DEFAULT_MODEL ? null : modelId,
      toolIds,
      knowledgeBaseIds: knowledgeIds,
    });
  };

  const nameError = errors.find((error) => error.fieldId === FIELDS.name)?.message;

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        assistant === null
          ? t('agents.assistants.dialog.createTitle')
          : t('agents.assistants.dialog.editTitle', { name: assistant.name })
      }
      submitLabel={assistant === null ? t('agents.assistants.dialog.create') : t('agents.common.save')}
      onSubmit={submit}
      errors={errors}
      pending={save.isPending}
      size="lg"
    >
      <TextField
        id={FIELDS.name}
        label={t('agents.common.nameLabel')}
        value={name}
        onChange={(value) => {
          setName(value);
          if (nameError !== undefined && value.trim() !== '') setErrors([]);
        }}
        required
        autoComplete="off"
        {...(nameError === undefined ? {} : { error: nameError })}
      />
      <TextField
        id={FIELDS.description}
        label={t('agents.common.descriptionLabel')}
        value={description}
        onChange={setDescription}
        autoComplete="off"
      />
      <TextArea
        id={FIELDS.instructions}
        label={t('agents.assistants.dialog.instructionsLabel')}
        description={t('agents.assistants.dialog.instructionsDescription')}
        value={instructions}
        onChange={setInstructions}
        rows={5}
      />
      {models.data === undefined || models.data.models.length === 0 ? null : (
        <Select<string>
          id={FIELDS.model}
          label={t('agents.assistants.dialog.modelLabel')}
          value={modelId}
          onChange={setModelId}
          options={[
            { value: DEFAULT_MODEL, label: t('agents.assistants.defaultModel') },
            ...models.data.models.map((model) => ({ value: model.id, label: t('agents.data', { value: model.name }) })),
          ]}
        />
      )}
      {CAPABILITIES.agents.tools ? (
        <Combobox
          multiple
          id={FIELDS.tools}
          label={t('agents.assistants.dialog.toolsLabel')}
          value={toolIds}
          onChange={setToolIds}
          loading={tools.isPending}
          emptyLabel={t('agents.assistants.dialog.noTools')}
          options={(tools.data?.tools ?? []).map((tool) => ({
            value: tool.id,
            label: tool.title,
            detail: tool.source.kind === 'connector' ? tool.source.connectorName : tool.name,
          }))}
        />
      ) : null}
      {CAPABILITIES.agents.knowledge ? (
        <Combobox
          multiple
          id={FIELDS.knowledge}
          label={t('agents.assistants.dialog.knowledgeLabel')}
          value={knowledgeIds}
          onChange={setKnowledgeIds}
          loading={knowledge.isPending}
          emptyLabel={t('agents.assistants.dialog.noKnowledge')}
          options={(knowledge.data?.knowledgeBases ?? []).map((base) => ({ value: base.id, label: base.name }))}
        />
      ) : null}
    </FormDialog>
  );
}
