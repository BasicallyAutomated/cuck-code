/**
 * A Claude subscription's sign-in (A4e.5; docs/w0/A0.7): its state on the server (the badge), and the "Sign in"
 * action: on the server's machine, a terminal right here that runs Claude Code's OWN sign-in for that account in its
 * own folder (./SignInTerminal.tsx; 2026-11-20); on the person's computer, the `<command> claude` command to run
 * there. This app never takes part in the sign-in: the person signs in through Anthropic's flow, and the state is
 * Claude Code's own answer.
 */
import { brand } from '#brand';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ClaudeSignInState } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { kebab } from '../../../lib/kebab.ts';
import { Badge, Button, CopyField, Dialog, Heading, Inline, Stack, Text } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { signInStateQuery } from './queries.ts';
import { claudeSignIn, harnessWords, signInApiFor, type SignInAccount, type SignInHarness } from './sign-in-api.ts';
import { SignInTerminal } from './SignInTerminal.tsx';

/** The command people type (brand `app.cli.command`, else the slug of the name: brand/derive.ts `cliNamesOf`). */
const COMMAND =
  (brand.app as { readonly name: string; readonly cli?: { readonly command: string } }).cli?.command ??
  kebab(brand.app.name);

type Shown = Exclude<ClaudeSignInState['state'], 'api-key'>;
const TONE = {
  'signed-in': 'success',
  'not-signed-in': 'warning',
  'not-installed': 'neutral',
  unknown: 'neutral',
} as const satisfies Record<Shown, 'success' | 'warning' | 'neutral'>;

export function SignInBadge({
  account,
  harness: given,
}: {
  readonly account: SignInAccount;
  readonly harness?: SignInHarness;
}) {
  const t = useCopy();
  const harness = given ?? claudeSignIn();
  const { api } = useServices();
  const query = useQuery(signInStateQuery(signInApiFor(api, harness), account.id));
  const state = query.data?.state;
  if (state === undefined) return <Badge>{t('aiAccounts.claude.state.loading')}</Badge>;
  if (state === 'api-key') return null;
  return (
    <Badge tone={TONE[state]}>
      {t('aiAccounts.claude.state.label', {
        state:
          state === 'not-installed'
            ? t('aiAccounts.claude.state.not-installed', harnessWords(harness))
            : t(`aiAccounts.claude.state.${state}`),
      })}
    </Badge>
  );
}

export function SignInAction({
  account,
  describedById,
  harness: given,
}: {
  readonly account: SignInAccount;
  readonly describedById: string;
  /** Which harness's CLI signs it in: Claude Code by default (src/app/ai-accounts/harness/ uses it for every one). */
  readonly harness?: SignInHarness;
}) {
  const t = useCopy();
  const harness = given ?? claudeSignIn();
  const { api } = useServices();
  const [open, setOpen] = useState(false);
  const words = harnessWords(harness);
  const query = useQuery({ ...signInStateQuery(signInApiFor(api, harness), account.id), enabled: open });
  const server = query.data?.signInCommand ?? null;
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        icon="terminal"
        aria-describedby={describedById}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('aiAccounts.claude.signIn.action')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('aiAccounts.claude.signIn.title', { label: t('aiAccounts.claude.data', { value: account.label }) })}
        description={t('aiAccounts.claude.signIn.description', words)}
        footer={
          <Inline gap="2" justify="end" wrap>
            <Button
              variant="secondary"
              loading={query.isFetching}
              onClick={() => {
                void query.refetch();
              }}
            >
              {t('aiAccounts.claude.signIn.check')}
            </Button>
            <Button
              onClick={() => {
                setOpen(false);
              }}
            >
              {t('aiAccounts.claude.signIn.done')}
            </Button>
          </Inline>
        }
      >
        <Stack gap="4">
          {account.kind === 'claude-subscription' || harness.id !== 'claude-code' ? (
            <SignInBadge account={account} harness={harness} />
          ) : null}
          <Stack gap="2">
            <Heading level={3} size="sm">
              {t('aiAccounts.claude.signIn.here')}
            </Heading>
            {query.data?.state === 'not-installed' ? (
              <Text size="sm" tone="muted">
                {t('aiAccounts.claude.signIn.notInstalled', words)}
              </Text>
            ) : (
              <>
                <Text size="sm" tone="muted">
                  {t('aiAccounts.claude.signIn.hereDescription', words)}
                </Text>
                <SignInTerminal account={account} harness={harness} />
              </>
            )}
          </Stack>
          {harness.id !== 'claude-code' ? null : (
            <CopyField
              label={t('aiAccounts.claude.signIn.local', { command: COMMAND })}
              description={t('aiAccounts.claude.signIn.localDescription')}
              value={`${COMMAND} claude sign-in --account ${account.id}`}
              copiedMessage={t('aiAccounts.claude.signIn.copied')}
            />
          )}
          {server === null ? null : (
            <CopyField
              label={t('aiAccounts.claude.signIn.server')}
              description={t('aiAccounts.claude.signIn.serverDescription')}
              value={server}
              copiedMessage={t('aiAccounts.claude.signIn.copied')}
            />
          )}
        </Stack>
      </Dialog>
    </>
  );
}
