/**
 * Adds an online repository to the project: its https address, what to call it, the branch, and the project secret
 * that signs in (none: public, read only). The server checks the address again; it is fetched right after.
 */
import { useQuery } from '@tanstack/react-query';
import { FormDialog, Select, Stack, Text, TextField, type FormFieldError } from '@cuckcode/ui';
import { useState } from 'react';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useOnlineRepoActions } from './use-online-repos.ts';
import { nameOf } from './words.ts';

const NO_SECRET = '';

export function AddRepoDialog(props: {
  readonly projectId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const { create } = useOnlineRepoActions(props.projectId);
  const secrets = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'secrets', props.projectId],
    queryFn: ({ signal }) => api.listCodeProjectSecrets(props.projectId, { signal }),
  });
  const names = (secrets.data?.items ?? []).map((item) => item.name);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [secret, setSecret] = useState(NO_SECRET);
  const [tried, setTried] = useState(false);

  const urlError =
    url.trim() === ''
      ? t('onlineRepos.add.required')
      : /^https:\/\/[^/\s]+\/\S+$/i.test(url.trim())
        ? null
        : t('onlineRepos.add.notHttps');
  const branchError = branch.trim() === '' ? t('onlineRepos.add.required') : null;
  const errors: FormFieldError[] = tried
    ? [
        ...(urlError === null ? [] : [{ fieldId: 'online-repo-url', message: urlError }]),
        ...(branchError === null ? [] : [{ fieldId: 'online-repo-branch', message: branchError }]),
      ]
    : [];

  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('onlineRepos.add.title')}
      description={t('onlineRepos.add.description')}
      submitLabel={t('onlineRepos.add.submit')}
      pending={create.isPending}
      errors={errors}
      onSubmit={() => {
        setTried(true);
        if (urlError !== null || branchError !== null) return;
        create.mutate(
          {
            url: url.trim(),
            name: name.trim() === '' ? nameOf(url) : name.trim(),
            branch: branch.trim(),
            credentialSecret: secret === NO_SECRET ? null : secret,
          },
          {
            onSuccess: () => {
              props.onOpenChange(false);
            },
          },
        );
      }}
    >
      <Stack gap="3">
        <TextField
          id="online-repo-url"
          label={t('onlineRepos.add.url')}
          description={t('onlineRepos.add.urlHelp')}
          value={url}
          onChange={setUrl}
          autoComplete="off"
          required
          {...(tried && urlError !== null ? { error: urlError } : {})}
        />
        <TextField
          id="online-repo-name"
          label={t('onlineRepos.add.name')}
          description={t('onlineRepos.add.nameHelp')}
          value={name}
          onChange={setName}
          autoComplete="off"
        />
        <TextField
          id="online-repo-branch"
          label={t('onlineRepos.add.branch')}
          value={branch}
          onChange={setBranch}
          autoComplete="off"
          required
          {...(tried && branchError !== null ? { error: branchError } : {})}
        />
        {names.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('onlineRepos.add.noSecrets')}
          </Text>
        ) : (
          <Select<string>
            id="online-repo-secret"
            label={t('onlineRepos.add.secret')}
            description={t('onlineRepos.add.secretHelp')}
            value={secret}
            onChange={setSecret}
            options={[
              { value: NO_SECRET, label: t('onlineRepos.add.noSecret') },
              ...names.map((value) => ({ value, label: t('onlineRepos.add.option', { name: value }) })),
            ]}
          />
        )}
      </Stack>
    </FormDialog>
  );
}
