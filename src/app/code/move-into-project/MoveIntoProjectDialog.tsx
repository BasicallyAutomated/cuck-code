/**
 * "Move into a project…" (2026-11-24): moves a projectless chat's session, with its whole history, into one of
 * the person's projects or a new one (an empty folder named after it, the way a Scratch promotion makes one), through
 * `moveProjectlessChat`. Shared by the Code tab's Chats and the Chat tab's conversations, so it lives here (a feature
 * never imports another). A chat answering now is refused (`conflict`), which it says.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSession } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { FormDialog, RadioGroup, Select, Stack, TextField, useToast, type FormFieldError } from '@cuckcode/ui';
import { projectsQuery } from '../projects.ts';

type Where = 'project' | 'new';

export interface MoveIntoProjectDialogProps {
  /** The projectless chat's session. */
  readonly sessionId: string;
  readonly onClose: () => void;
  /** It moved: the session as it now is (a project's). */
  readonly onMoved: (session: CodeSession) => void;
}

export function MoveIntoProjectDialog({ sessionId, onClose, onMoved }: MoveIntoProjectDialogProps) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const projects = useQuery(projectsQuery(api));
  const list = projects.data?.data ?? [];
  const [where, setWhere] = useState<Where>('new');
  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const chosen = projectId === '' ? (list[0]?.id ?? '') : projectId;
  const move = useMutation({
    mutationFn: () =>
      api.moveProjectlessChat(
        sessionId,
        where === 'project' ? { to: 'project', projectId: chosen } : { to: 'new', name: name.trim() },
      ),
    onSuccess: (session) => {
      const target = where === 'new' ? name.trim() : (list.find((project) => project.id === chosen)?.name ?? '');
      toast.show({ title: t('chat.moveToProject.moved', { name: target }), tone: 'success' });
      onMoved(session);
    },
    onError: (error) => {
      const code = toApiErrorBody(error).code;
      toast.show({
        title: t('chat.moveToProject.failed'),
        description: code === 'conflict' ? t('chat.moveToProject.refused') : t(`errors.code.${code}`),
        tone: 'danger',
      });
    },
  });
  const fieldError = (id: string): CopyText | undefined => errors.find((error) => error.fieldId === id)?.message;
  const projectError = fieldError('move-chat-project');
  const nameError = fieldError('move-chat-name');
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('chat.moveToProject.title')}
      description={t('chat.moveToProject.description')}
      submitLabel={t('chat.moveToProject.submit')}
      pending={move.isPending}
      errors={errors}
      onSubmit={() => {
        if (where === 'project' && chosen === '') {
          setErrors([{ fieldId: 'move-chat-project', message: t('chat.moveToProject.projectRequired') }]);
          return;
        }
        if (where === 'new' && name.trim() === '') {
          setErrors([{ fieldId: 'move-chat-name', message: t('chat.moveToProject.nameRequired') }]);
          return;
        }
        setErrors([]);
        move.mutate();
      }}
    >
      <Stack gap="4">
        <RadioGroup
          id="move-chat-where"
          label={t('chat.moveToProject.where')}
          value={where}
          onChange={(next) => {
            setWhere(next);
            setErrors([]);
          }}
          options={[
            {
              value: 'new',
              label: t('chat.moveToProject.new'),
              description: t('chat.moveToProject.newDescription'),
            },
            {
              value: 'project',
              label: t('chat.moveToProject.existing'),
              description:
                list.length === 0 ? t('chat.moveToProject.noProjects') : t('chat.moveToProject.existingDescription'),
            },
          ]}
        />
        {where === 'new' ? (
          <TextField
            id="move-chat-name"
            label={t('chat.moveToProject.name')}
            value={name}
            onChange={(value) => {
              setName(value);
              if (value.trim() !== '') setErrors([]);
            }}
            required
            autoComplete="off"
            {...(nameError === undefined ? {} : { error: nameError })}
          />
        ) : list.length === 0 ? null : (
          <Select
            id="move-chat-project"
            label={t('chat.moveToProject.project')}
            value={chosen}
            // A project's name is data.
            options={list.map((project) => ({ value: project.id, label: project.name as CopyText }))}
            onChange={setProjectId}
            {...(projectError === undefined ? {} : { error: projectError })}
          />
        )}
      </Stack>
    </FormDialog>
  );
}
