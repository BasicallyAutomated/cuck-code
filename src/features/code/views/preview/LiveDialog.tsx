/** Sets a project's live preview up: the port its dev server listens on in the sandbox, and how to start it (A2c.1). */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { LivePreview } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, NumberField, Stack, TextField, useToast } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { commandOf, useFailure, useRefreshPreviews } from './use-previews.ts';

export function LiveDialog(props: { readonly live: LivePreview | null; readonly onClose: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const refresh = useRefreshPreviews();
  const failure = useFailure();
  const [port, setPort] = useState<number | null>(props.live?.port ?? 5173);
  const [command, setCommand] = useState(props.live?.command?.join(' ') ?? '');
  const portOk = port !== null && Number.isInteger(port) && port >= 1024 && port <= 65535;
  const save = useMutation({
    mutationFn: () => api.setLivePreview(project.id, { port: port ?? 0, command: commandOf(command) }),
    onSuccess: () => {
      toast.show({ tone: 'success', title: t('code.previews.live.saved') });
      refresh();
      props.onClose();
    },
    onError: failure,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={t('code.previews.live.dialogTitle')}
      description={t('code.previews.live.dialogDescription')}
      size="md"
      footer={
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={!portOk}
          onClick={() => {
            save.mutate();
          }}
        >
          {t('code.previews.live.save')}
        </Button>
      }
    >
      <Stack gap="3">
        <NumberField
          label={t('code.previews.live.portLabel')}
          description={t('code.previews.live.portDescription')}
          value={port}
          onChange={setPort}
          min={1024}
          max={65535}
          required
        />
        <TextField
          label={t('code.previews.live.commandLabel')}
          description={t('code.previews.live.commandDescription')}
          value={command}
          onChange={setCommand}
        />
      </Stack>
    </Dialog>
  );
}
