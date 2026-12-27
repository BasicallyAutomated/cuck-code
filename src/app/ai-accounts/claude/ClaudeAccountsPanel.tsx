/**
 * Settings › Claude Code accounts (A4e.5, A4e.6, A4h.5): the person's own Claude accounts of both kinds (a Claude
 * subscription, with its sign-in state and "Sign in" action, or their own Anthropic key, the alternative to a sign-in),
 * the app default, the one each project's Claude Code runs as for them, and the rollover note. A subscription holds NO
 * secret: Claude Code signs in by itself under the account's own folder, through Anthropic's own sign-in
 * (docs/w0/A0.7). A key goes inward once, into the app's sealed vault, and is never shown again. A lazy settings
 * section (the workbench module `myClaudeAccounts`).
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { AiAccount } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Badge,
  Button,
  Heading,
  Inline,
  ListRow,
  PasswordField,
  RowList,
  Stack,
  StateView,
  Text,
  TextField,
  useConfirm,
} from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/index.ts';
import { aiAccountsQuery } from '../queries.ts';
import { useCreateAccount, useDeleteAccount } from '../use-accounts.ts';
import { ClaudeDefault } from './ClaudeDefault.tsx';
import { ProjectAccounts } from './ProjectAccounts.tsx';
import { SignInAction, SignInBadge } from './SignIn.tsx';
import { claudeCodeQuery, claudeRolloverQuery } from './queries.ts';

const isClaude = (account: AiAccount): boolean => account.kind === 'claude-subscription' && account.scope === 'person';
/** One of the person's own Anthropic keys: it may be a project's Claude Code account too (billed to that key). */
const isOwnKey = (account: AiAccount): boolean =>
  account.kind === 'api-key' && account.vendor === 'anthropic' && account.scope === 'person';

function AddClaudeAccount({ onDone }: { readonly onDone: () => void }) {
  const t = useCopy();
  const create = useCreateAccount();
  const [name, setName] = useState('');
  const submit = (): void => {
    if (name.trim() === '') return;
    create.mutate(
      { label: name.trim(), kind: 'claude-subscription', vendor: 'anthropic', scope: 'person' },
      { onSuccess: onDone },
    );
  };
  return (
    <Stack gap="2">
      <TextField
        id="claude-account-name"
        label={t('aiAccounts.claude.nameField')}
        placeholder={t('aiAccounts.claude.namePlaceholder')}
        value={name}
        autoComplete="off"
        onChange={setName}
      />
      <Inline gap="2" wrap>
        <Button onClick={submit} loading={create.isPending} disabled={name.trim() === ''}>
          {t('aiAccounts.claude.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('aiAccounts.claude.cancel')}
        </Button>
      </Inline>
    </Stack>
  );
}

/** The alternative to a subscription sign-in (2026-11-17): the person's own Anthropic key, sealed on save. */
function AddClaudeKey({ onDone }: { readonly onDone: () => void }) {
  const t = useCopy();
  const create = useCreateAccount();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const ready = name.trim() !== '' && key.trim() !== '';
  const submit = (): void => {
    if (!ready) return;
    create.mutate(
      { label: name.trim(), kind: 'api-key', vendor: 'anthropic', scope: 'person', secret: key.trim() },
      {
        onSuccess: () => {
          setKey('');
          onDone();
        },
      },
    );
  };
  return (
    <Stack gap="2">
      <TextField
        id="claude-key-name"
        label={t('aiAccounts.claude.keyNameField')}
        placeholder={t('aiAccounts.claude.keyNamePlaceholder')}
        value={name}
        autoComplete="off"
        onChange={setName}
      />
      <PasswordField
        id="claude-key-secret"
        autoComplete="new-password"
        label={t('aiAccounts.claude.keyField')}
        description={t('aiAccounts.claude.keyDescription')}
        value={key}
        onChange={setKey}
        required
      />
      <Inline gap="2" wrap>
        <Button onClick={submit} loading={create.isPending} disabled={!ready}>
          {t('aiAccounts.claude.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('aiAccounts.claude.cancel')}
        </Button>
      </Inline>
    </Stack>
  );
}

/** Claude Code on the server's machine: its version, or plainly that this machine's sessions cannot use an account. */
function ClaudeCodeStatus() {
  const t = useCopy();
  const { api } = useServices();
  const code = useQuery(claudeCodeQuery(api));
  if (code.data === undefined)
    return (
      <Text size="sm" tone="muted">
        {t('aiAccounts.claude.code.checking')}
      </Text>
    );
  if (code.data.installed && code.data.version !== null)
    return <Badge tone="success">{t('aiAccounts.claude.code.installed', { version: code.data.version })}</Badge>;
  return (
    <Text size="sm" tone="muted">
      {t('aiAccounts.claude.code.missing')}
    </Text>
  );
}

function Rollover() {
  const t = useCopy();
  const { api } = useServices();
  const rollover = useQuery(claudeRolloverQuery(api));
  if (rollover.data?.state !== 'not_available') return null;
  return (
    <Stack gap="1">
      <Heading level={3} size="md">
        {t('aiAccounts.claude.rollover.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.claude.rollover.notAvailable')}
      </Text>
    </Stack>
  );
}

export function ClaudeAccountsPanel() {
  const t = useCopy();
  const { api } = useServices();
  const confirm = useConfirm();
  const query = useQuery(aiAccountsQuery(api));
  const remove = useDeleteAccount();
  const [adding, setAdding] = useState<'subscription' | 'key' | null>(null);
  const done = useCallback(() => {
    setAdding(null);
  }, []);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return (
    <Stack gap="6">
      <Text size="sm">{t('aiAccounts.claude.intro')}</Text>
      <Text size="sm" tone="muted">
        {t('aiAccounts.claude.signInNote')}
      </Text>
      <ClaudeCodeStatus />
      {adding === 'subscription' ? (
        <AddClaudeAccount onDone={done} />
      ) : adding === 'key' ? (
        <AddClaudeKey onDone={done} />
      ) : (
        <Inline justify="end" gap="2" wrap>
          <Button
            variant="secondary"
            icon="apiKey"
            onClick={() => {
              setAdding('key');
            }}
          >
            {t('aiAccounts.claude.addKey')}
          </Button>
          <Button
            icon="plus"
            onClick={() => {
              setAdding('subscription');
            }}
          >
            {t('aiAccounts.claude.add')}
          </Button>
        </Inline>
      )}
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.claude.regionLabel')}
        isEmpty={(data) => !data.accounts.some((account) => isClaude(account) || isOwnKey(account))}
        empty={{
          icon: 'apiKey',
          title: t('aiAccounts.claude.empty.title'),
          description: t('aiAccounts.claude.empty.description'),
        }}
        errorTitle={t('aiAccounts.claude.errorTitle')}
      >
        {(data) => {
          const live = data.accounts.filter((account) => account.status.kind !== 'revoked');
          const choices = [...live.filter(isClaude), ...live.filter(isOwnKey)];
          return (
            <Stack gap="6">
              <RowList label={t('aiAccounts.claude.listLabel')}>
                {choices.map((account) => (
                  <ListRow
                    key={account.id}
                    title={account.label}
                    titleId={`claude-account-title-${account.id}`}
                    badges={
                      account.kind === 'api-key' ? (
                        <Badge>{t('aiAccounts.claude.keyBadge')}</Badge>
                      ) : (
                        <SignInBadge account={account} />
                      )
                    }
                    trailing={
                      <Inline gap="2" wrap>
                        {account.kind === 'api-key' ? null : (
                          <SignInAction account={account} describedById={`claude-account-title-${account.id}`} />
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="trash"
                          loading={remove.isPending && remove.variables === account.id}
                          onClick={() => {
                            void confirm({
                              title: t('aiAccounts.claude.removeConfirm.title', { label: account.label }),
                              description: t('aiAccounts.claude.removeConfirm.description'),
                              confirmLabel: t('aiAccounts.claude.removeConfirm.confirm'),
                              tone: 'danger',
                            }).then((yes) => {
                              if (yes) remove.mutate(account.id);
                            });
                          }}
                        >
                          {t('aiAccounts.claude.remove')}
                        </Button>
                      </Inline>
                    }
                  />
                ))}
              </RowList>
              <ClaudeDefault accounts={choices} />
              {/* With no account to pick, a project has nothing to choose: its rows (one request each) wait for one. */}
              {choices.length === 0 ? null : <ProjectAccounts accounts={choices} />}
            </Stack>
          );
        }}
      </StateView>
      <Rollover />
    </Stack>
  );
}
