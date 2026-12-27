/**
 * The optional push of a task's branch to an outside remote (A2b.10): the remote's URL and the NAME of the project
 * secret that holds its credential, both explicit (there is no default remote; the server allows only the remotes a
 * person registered, CODE_PUSH_REMOTES). The value of the secret is never typed here, sent or shown: git's answer
 * comes back with `[secret:NAME]` in its place.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Callout, CodeBlock, Disclosure, ErrorState, Stack, Text, TextField } from '@cuckcode/ui';

export function PushForm({ projectId, taskId }: { readonly projectId: string; readonly taskId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const [remote, setRemote] = useState('');
  const [secret, setSecret] = useState('');
  const [username, setUsername] = useState('');
  const push = useMutation({
    mutationFn: () =>
      api.pushCodeTaskBranch(projectId, taskId, {
        remote: remote.trim(),
        credentialSecret: secret.trim(),
        ...(username.trim() === '' ? {} : { username: username.trim() }),
      }),
  });
  const ready = remote.trim() !== '' && secret.trim() !== '';
  return (
    <Disclosure showLabel={t('code.review.push.title')} hideLabel={t('code.review.push.title')}>
      <div data-ui="review-push">
        <Stack gap="3">
          <Text size="sm" tone="muted">
            {t('code.review.push.description')}
          </Text>
          <TextField
            label={t('code.review.push.remote')}
            type="url"
            value={remote}
            onChange={setRemote}
            autoComplete="off"
          />
          <TextField label={t('code.review.push.secret')} value={secret} onChange={setSecret} autoComplete="off" />
          <TextField
            label={t('code.review.push.username')}
            value={username}
            onChange={setUsername}
            autoComplete="off"
          />
          <Button
            icon="upload"
            disabled={!ready}
            loading={push.isPending}
            onClick={() => {
              push.mutate();
            }}
          >
            {t('code.review.push.submit')}
          </Button>
          {push.status === 'success' ? (
            <Callout
              tone="success"
              title={t('code.review.push.done', { branch: push.data.branch, remote: push.data.remote })}
            >
              <CodeBlock code={push.data.output}>{push.data.output}</CodeBlock>
            </Callout>
          ) : null}
          {push.status === 'error' ? (
            <ErrorState compact title={t('code.review.push.failed')} error={toApiErrorBody(push.error)} />
          ) : null}
        </Stack>
      </div>
    </Disclosure>
  );
}
