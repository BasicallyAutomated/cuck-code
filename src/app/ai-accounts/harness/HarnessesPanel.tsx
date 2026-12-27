/**
 * Settings › Harnesses (2026-11-29: Codex and OpenCode harnesses beside Claude Code, signed in): every harness of the server's list (src/api/contract/chat-harnesses.ts), each with
 * its status on this machine (installed, its version, whether it can answer a chat now and why not) and its accounts.
 *
 *  - A harness that signs in through its terminal (`terminal`: Claude Code's subscription, Codex's ChatGPT plan) shows
 *    each account's sign-in state and the one Sign in action (../claude/SignIn.tsx, generalized: the same proxied
 *    terminal for every harness), and makes an account of that harness's kind.
 *  - A harness that runs on keys (`api-key`: OpenCode) lists the key accounts it can use and points to My AI accounts
 *    for adding one; nothing is typed here.
 *  - A harness this build has no server side for (Codex until its lane lands) says so.
 *
 * A lazy settings section (the workbench module `myHarnesses`). Nothing here is per harness: a harness the server lists
 * later shows up with no change to this file.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Heading,
  Inline,
  ListRow,
  RowList,
  Stack,
  StateView,
  Text,
  TextField,
} from '@cuckcode/ui';
import type { ChatHarness, ChatHarnessAccount, ChatHarnessSignInMethod } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/index.ts';
import { useCreateAccount } from '../use-accounts.ts';
import { SignInAction, SignInBadge } from '../claude/SignIn.tsx';
import { signInHarnessOf } from '../claude/sign-in-api.ts';

const STATE_TONE = {
  ready: 'success',
  'signed-in': 'success',
  'not-signed-in': 'warning',
  unknown: 'neutral',
  unavailable: 'warning',
} as const satisfies Record<ChatHarnessAccount['state'], 'success' | 'warning' | 'neutral'>;

type TerminalMethod = Extract<ChatHarnessSignInMethod, { kind: 'terminal' }>;
type KeyMethod = Extract<ChatHarnessSignInMethod, { kind: 'api-key' }>;

const terminalOf = (harness: ChatHarness): TerminalMethod | null =>
  harness.signIn.find((method): method is TerminalMethod => method.kind === 'terminal') ?? null;
const keysOf = (harness: ChatHarness): KeyMethod | null =>
  harness.signIn.find((method): method is KeyMethod => method.kind === 'api-key') ?? null;

/** Names an account for a terminal harness: its own folder, signed in afterwards through Sign in. */
function AddSignInAccount({
  harness,
  method,
  onDone,
}: {
  readonly harness: ChatHarness;
  readonly method: TerminalMethod;
  readonly onDone: () => void;
}) {
  const t = useCopy();
  const create = useCreateAccount();
  const [name, setName] = useState('');
  const submit = (): void => {
    if (name.trim() === '') return;
    create.mutate(
      { label: name.trim(), kind: method.accountKind, vendor: method.vendor, scope: 'person' },
      { onSuccess: onDone },
    );
  };
  return (
    <Stack gap="2">
      <TextField
        id={`harness-account-name-${harness.id}`}
        label={t('aiAccounts.harnesses.nameField', { name: harness.name })}
        value={name}
        autoComplete="off"
        onChange={setName}
      />
      <Inline gap="2" wrap>
        <Button onClick={submit} loading={create.isPending} disabled={name.trim() === ''}>
          {t('aiAccounts.harnesses.save')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('aiAccounts.harnesses.cancel')}
        </Button>
      </Inline>
    </Stack>
  );
}

function HarnessCard({ harness }: { readonly harness: ChatHarness }) {
  const t = useCopy();
  const [adding, setAdding] = useState(false);
  const done = useCallback(() => {
    setAdding(false);
  }, []);
  const terminal = terminalOf(harness);
  const keys = keysOf(harness);
  const identity = harness.id === 'cuck-code' ? null : signInHarnessOf(harness.id, harness.name);
  const titleId = `harness-title-${harness.id}`;
  return (
    <Card as="li" variant="outline" aria-labelledby={titleId}>
      <Stack gap="3">
        <Inline gap="2" align="center" wrap>
          <Heading level={3} size="md" id={titleId}>
            {t('aiAccounts.harnesses.name', { name: harness.name })}
          </Heading>
          {harness.install === null ? null : harness.install.installed ? (
            <Badge tone="success">
              {harness.install.version === null
                ? t('aiAccounts.harnesses.installed')
                : t('aiAccounts.harnesses.installedVersion', { version: harness.install.version })}
            </Badge>
          ) : (
            <Badge tone="warning">{t('aiAccounts.harnesses.notInstalled')}</Badge>
          )}
          <Badge tone={harness.availability.state === 'available' ? 'success' : 'neutral'}>
            {harness.availability.state === 'available'
              ? t('aiAccounts.harnesses.available')
              : t(`aiAccounts.harnesses.unavailable.${harness.availability.reason}`)}
          </Badge>
        </Inline>
        <Text size="sm">{t('aiAccounts.harnesses.description', { description: harness.description })}</Text>
        {harness.availability.state === 'unavailable' ? (
          <Text size="sm" tone="muted">
            {t('aiAccounts.harnesses.detail', { detail: harness.availability.detail })}
          </Text>
        ) : null}
        {harness.signIn.some((method) => method.kind === 'none') ? (
          <Text size="sm" tone="muted">
            {t('aiAccounts.harnesses.signInNone')}
          </Text>
        ) : null}
        {keys === null ? null : (
          <Text size="sm" tone="muted">
            {t('aiAccounts.harnesses.signInKeys', { name: harness.name, vendors: keys.vendors.join(', ') })}
          </Text>
        )}
        {terminal === null ? null : (
          <Text size="sm" tone="muted">
            {t('aiAccounts.harnesses.signInTerminal', { name: harness.name })}
          </Text>
        )}
        {harness.accounts.length === 0 ? null : (
          <RowList label={t('aiAccounts.harnesses.accounts', { name: harness.name })}>
            {harness.accounts.map((entry) => {
              // A terminal account signs in through the harness's own sign-in (its id, label and kind are enough).
              const account =
                entry.signIn === 'terminal' && terminal !== null
                  ? { id: entry.id, label: entry.label, kind: terminal.accountKind }
                  : undefined;
              const rowTitle = `harness-${harness.id}-account-${entry.id}`;
              return (
                <ListRow
                  key={entry.id}
                  title={entry.label}
                  titleId={rowTitle}
                  {...(entry.detail === null ? {} : { description: entry.detail })}
                  badges={
                    entry.signIn === 'terminal' && account !== undefined && identity !== null ? (
                      <SignInBadge account={account} harness={identity} />
                    ) : (
                      <Badge tone={STATE_TONE[entry.state]}>{t(`aiAccounts.harnesses.state.${entry.state}`)}</Badge>
                    )
                  }
                  trailing={
                    entry.signIn === 'terminal' && account !== undefined && identity !== null ? (
                      <SignInAction account={account} describedById={rowTitle} harness={identity} />
                    ) : undefined
                  }
                />
              );
            })}
          </RowList>
        )}
        {terminal === null ? null : adding ? (
          <AddSignInAccount harness={harness} method={terminal} onDone={done} />
        ) : (
          <Inline gap="2" wrap>
            <Button
              size="sm"
              variant="secondary"
              icon="plus"
              aria-describedby={titleId}
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('aiAccounts.harnesses.add')}
            </Button>
          </Inline>
        )}
      </Stack>
    </Card>
  );
}

export function HarnessesPanel() {
  const t = useCopy();
  const { api } = useServices();
  const list = useQuery({
    queryKey: ['chat-harnesses'] as const,
    queryFn: ({ signal }) => api.listChatHarnesses({ signal }),
  });
  return (
    <Stack gap="4">
      <Text size="sm">{t('aiAccounts.harnesses.intro')}</Text>
      <StateView
        state={toAsyncState(list, () => void list.refetch())}
        label={t('aiAccounts.harnesses.regionLabel')}
        errorTitle={t('aiAccounts.harnesses.errorTitle')}
        isEmpty={(data) => data.harnesses.length === 0}
        empty={{ icon: 'routeCode', title: t('aiAccounts.harnesses.empty') }}
      >
        {(data) => (
          <Stack as="ul" gap="3">
            {data.harnesses.map((harness) => (
              <HarnessCard key={harness.id} harness={harness} />
            ))}
          </Stack>
        )}
      </StateView>
    </Stack>
  );
}

export { HarnessesPanel as Component };
