/**
 * A model's own instructions (2026-11-26; server/features/models/instructions.ts): a catalogue row's Instructions button opens one text,
 * added to the system prompt of every reply that model gives. Empty saves as none.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, FormDialog, TextArea, useToast } from '@cuckcode/ui';
import { MAX_MODEL_INSTRUCTIONS, type CatalogueModel } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';

/** The list's query key (ModelsView reads it; a save writes its answer there). */
const INSTRUCTIONS_KEY = ['models', 'instructions'] as const;

export function ModelInstructionsAction({
  model,
  current,
}: {
  readonly model: CatalogueModel;
  /** The model's saved instructions ('' for none). */
  readonly current: string;
}) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        icon="edit"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('aiAccounts.models.instructions.open')}
      </Button>
      {open ? (
        <InstructionsDialog
          model={model}
          current={current}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function InstructionsDialog({
  model,
  current,
  onClose,
}: {
  readonly model: CatalogueModel;
  readonly current: string;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [text, setText] = useState(current);
  const save = useMutation({
    mutationFn: () =>
      api.setModelInstruction({
        modelId: model.id,
        instructions: text.trim() === '' ? null : text.trim().slice(0, MAX_MODEL_INSTRUCTIONS),
      }),
    onSuccess: (list) => {
      client.setQueryData(INSTRUCTIONS_KEY, list);
      toast.show({
        title: t(
          text.trim() === '' ? 'aiAccounts.models.instructions.removed' : 'aiAccounts.models.instructions.saved',
        ),
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      toast.show({
        title: t('aiAccounts.models.instructions.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('aiAccounts.models.instructions.title', { name: model.displayName })}
      description={t('aiAccounts.models.instructions.description')}
      submitLabel={t('aiAccounts.models.instructions.save')}
      pending={save.isPending}
      onSubmit={() => {
        save.mutate();
      }}
    >
      <TextArea
        id={`model-instructions-${model.id}`}
        label={t('aiAccounts.models.instructions.field')}
        value={text}
        onChange={(next) => {
          setText(next.slice(0, MAX_MODEL_INSTRUCTIONS));
        }}
        rows={6}
      />
    </FormDialog>
  );
}
