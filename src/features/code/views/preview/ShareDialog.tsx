/**
 * Who can open a live preview or a page (A2c.5): private (people who can see the project), named people, a password,
 * or public. The link stays the same; the mode decides who it opens for.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { PreviewShare, PreviewShareMode, PreviewShareTarget } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, CopyField, Dialog, PasswordField, RadioGroup, Stack, TextField, useToast } from '@cuckcode/ui';
import { useFailure, useRefreshPreviews } from './use-previews.ts';

const MODES: readonly PreviewShareMode[] = ['private', 'people', 'password', 'public'];

export function PreviewShareDialog(props: {
  readonly target: PreviewShareTarget;
  readonly share: PreviewShare;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const refresh = useRefreshPreviews();
  const failure = useFailure();
  const [mode, setMode] = useState<PreviewShareMode>(props.share.mode);
  const [people, setPeople] = useState(props.share.people.map((person) => person.email).join(', '));
  const [password, setPassword] = useState('');
  const needsPassword = mode === 'password' && !props.share.hasPassword && password.length < 8;
  const save = useMutation({
    mutationFn: () =>
      api.setPreviewShare({
        target: props.target,
        mode,
        people:
          mode === 'people'
            ? people
                .split(',')
                .map((email) => email.trim())
                .filter((email) => email !== '')
            : [],
        password: mode === 'password' && password !== '' ? password : null,
      }),
    onSuccess: () => {
      toast.show({ tone: 'success', title: t('code.previews.share.saved') });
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
      title={t('code.previews.share.title')}
      description={t('code.previews.share.description')}
      size="md"
      footer={
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={needsPassword}
          onClick={() => {
            save.mutate();
          }}
        >
          {t('code.previews.share.save')}
        </Button>
      }
    >
      <Stack gap="3">
        <RadioGroup
          label={t('code.previews.share.mode')}
          value={mode}
          onChange={setMode}
          options={MODES.map((value) => ({
            value,
            label: t(`code.previews.share.${value}`),
            description: t(`code.previews.share.${value}Description`),
          }))}
        />
        {mode === 'people' ? (
          <TextField
            label={t('code.previews.share.peopleLabel')}
            description={t('code.previews.share.peopleHint')}
            value={people}
            onChange={setPeople}
          />
        ) : null}
        {mode === 'password' ? (
          <PasswordField
            label={t('code.previews.share.passwordLabel')}
            {...(props.share.hasPassword ? { description: t('code.previews.share.passwordKeep') } : {})}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
          />
        ) : null}
        <CopyField label={t('code.previews.share.link')} value={props.share.link} />
      </Stack>
    </Dialog>
  );
}
