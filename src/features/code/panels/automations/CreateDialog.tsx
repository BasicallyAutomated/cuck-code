/**
 * Making an automation from the panel: a schedule (every N minutes), a signed webhook, or a monitor on a URL, with an
 * optional prompt for the session it starts and its outputs (a report, a notification). The rest (commands, logs,
 * tasks, review branches, outgoing webhooks) is the API's. A webhook's signing secret and address are shown once,
 * after it is made.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Button,
  Checkbox,
  CodeBlock,
  Dialog,
  NumberField,
  Select,
  Stack,
  Text,
  TextArea,
  TextField,
  useToast,
} from '@cuckcode/ui';
import type {
  AutomationOutput,
  CodeTrigger,
  CreateCodeTriggerRequest,
  CreatedCodeTrigger,
  TriggerSource,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

type Kind = 'schedule' | 'webhook' | 'monitor';

export interface CreateDialogProps {
  readonly open: boolean;
  readonly projectId: string;
  readonly onClose: () => void;
  readonly onCreated: (trigger: CodeTrigger) => void;
}

export function CreateDialog(props: CreateDialogProps) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('schedule');
  const [minutes, setMinutes] = useState<number | null>(60);
  const [url, setUrl] = useState('');
  const [prompt, setPrompt] = useState('');
  const [report, setReport] = useState(true);
  const [notify, setNotify] = useState(true);
  const [made, setMade] = useState<CreatedCodeTrigger | null>(null);
  const close = () => {
    setMade(null);
    setName('');
    setPrompt('');
    props.onClose();
  };
  const create = useMutation({
    mutationFn: (body: CreateCodeTriggerRequest) => api.createCodeTrigger(props.projectId, body),
    onSuccess: (result) => {
      props.onCreated(result.trigger);
      toast.show({ title: t('code.automations.create.created'), tone: 'success' });
      if (result.hookUrl === null) close();
      else setMade(result);
    },
    onError: (error) => {
      toast.show({
        title: t('code.automations.create.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const source = (): TriggerSource =>
    kind === 'schedule'
      ? { kind: 'schedule', cadence: { kind: 'every', minutes: minutes ?? 60 } }
      : kind === 'webhook'
        ? { kind: 'webhook' }
        : { kind: 'monitor', check: { kind: 'url', url, expectStatus: null }, everySeconds: 60, debounce: 3 };
  const outputs: AutomationOutput[] = [
    ...(report ? [{ kind: 'report' } as const] : []),
    ...(notify ? [{ kind: 'notification' } as const] : []),
  ];
  const ready =
    name.trim() !== '' &&
    (prompt.trim() !== '' || outputs.length > 0) &&
    (kind !== 'monitor' || url.trim() !== '') &&
    (kind !== 'schedule' || minutes !== null);
  const footer =
    made === null ? (
      <>
        <Button variant="ghost" onClick={close}>
          {t('code.automations.create.cancel')}
        </Button>
        <Button
          disabled={!ready}
          loading={create.isPending}
          onClick={() => {
            create.mutate({
              name: name.trim(),
              source: source(),
              action: { prompt: prompt.trim() === '' ? null : prompt.trim(), mode: 'plan', outputs },
            });
          }}
        >
          {t('code.automations.create.submit')}
        </Button>
      </>
    ) : (
      <Button onClick={close}>{t('code.automations.create.done')}</Button>
    );
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t('code.automations.create.title')}
      footer={footer}
    >
      {made === null ? (
        <Stack gap="3">
          <TextField id="automation-name" label={t('code.automations.create.name')} value={name} onChange={setName} />
          <Select<Kind>
            id="automation-kind"
            label={t('code.automations.create.kind')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'schedule', label: t('code.automations.create.schedule') },
              { value: 'webhook', label: t('code.automations.create.webhook') },
              { value: 'monitor', label: t('code.automations.create.monitor') },
            ]}
          />
          {kind === 'schedule' ? (
            <NumberField
              id="automation-minutes"
              label={t('code.automations.create.minutes')}
              value={minutes}
              onChange={setMinutes}
              min={5}
              max={10_080}
            />
          ) : null}
          {kind === 'monitor' ? (
            <TextField
              id="automation-url"
              type="url"
              label={t('code.automations.create.url')}
              value={url}
              onChange={setUrl}
            />
          ) : null}
          <TextArea
            id="automation-prompt"
            label={t('code.automations.create.prompt')}
            description={t('code.automations.create.promptHelp')}
            value={prompt}
            onChange={setPrompt}
            rows={3}
          />
          <Checkbox
            id="automation-report"
            label={t('code.automations.create.report')}
            checked={report}
            onChange={setReport}
          />
          <Checkbox
            id="automation-notify"
            label={t('code.automations.create.notification')}
            checked={notify}
            onChange={setNotify}
          />
        </Stack>
      ) : (
        <Stack gap="3">
          <Text>{t('code.automations.create.secretHelp')}</Text>
          <Text tone="muted">{t('code.automations.create.secretTitle')}</Text>
          <CodeBlock code={made.secret}>{made.secret}</CodeBlock>
          <Text tone="muted">{t('code.automations.create.hookUrl')}</Text>
          <CodeBlock code={made.hookUrl ?? ''}>{made.hookUrl ?? ''}</CodeBlock>
        </Stack>
      )}
    </Dialog>
  );
}
