/**
 * Signing a Claude subscription in (or out) on the server's machine, from the page (2026-11-20; docs/w0/A0.7): a
 * terminal there that runs only Claude Code's OWN `auth login` (or `auth logout`) under the account's own folder
 * (POST /v1/ai-claude-sign-ins/:accountId/terminals).
 *
 * The card proxies that terminal (2026-11-24):
 * the server reads what Claude Code prints, the card shows its link as a button and asks for the code in a plain
 * field (./SignInProxy.tsx), and the server types the code into Claude Code (`sendClaudeSignInCode`). The terminal
 * itself stays under "Show the terminal", collapsed, as a fallback.
 *
 * The progress is fetched when the terminal prints something (its stream is already followed) and on a slow poll that
 * backs off (./sign-in-progress.ts), stopping once the sign-in has finished, so a dead stream still moves the card on.
 */
import { Button, Disclosure, Inline, Stack, Terminal, Text, useToast } from '@cuckcode/ui';
import { createRealtimeTransport, type WorkspaceTerminal } from '@cuckcode/ui/code';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CodeTerminal, OpenClaudeSignInTerminalRequest } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { followTerminal } from '../../code/terminal/follow-terminal.ts';
import { createTerminalLink } from '../../code/terminal/terminal-link.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import {
  claudeSignIn,
  harnessWords,
  signInApiFor,
  signInStateKeyFor,
  type SignInAccount,
  type SignInHarness,
} from './sign-in-api.ts';
import { SignInProxy } from './SignInProxy.tsx';
import { signInProgressKey, signInProgressQuery } from './sign-in-progress.ts';

interface Open {
  readonly view: CodeTerminal;
  readonly action: OpenClaudeSignInTerminalRequest['action'];
  readonly terminal: WorkspaceTerminal;
  readonly dispose: () => void;
}

/** How soon after the terminal prints something the progress is asked for (a burst of output is one fetch). */
const OUTPUT_SETTLE_MS = 200;

export function SignInTerminal({
  account,
  harness: given,
}: {
  readonly account: SignInAccount;
  /** Which harness's CLI signs it in (Claude Code by default; another goes through the generic endpoints). */
  readonly harness?: SignInHarness;
}) {
  const t = useCopy();
  const harness = given ?? claudeSignIn();
  // The effects below key on the harness's id: a new object each render must not re-run them.
  const harnessId = harness.id;
  const { api } = useServices();
  const signIn = signInApiFor(api, harness);
  const words = harnessWords(harness);
  const client = useQueryClient();
  const toast = useToast();
  const [current, setCurrent] = useState<Open | null>(null);
  const live = useRef<Open | null>(null);
  const progress = useQuery({
    ...signInProgressQuery(signIn, account.id, current?.view.id ?? ''),
    enabled: current !== null,
  });
  const open = useMutation({
    mutationFn: (action: OpenClaudeSignInTerminalRequest['action']) =>
      signIn.open(account.id, { action, cols: 100, rows: 24 }),
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.claude.signIn.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  useEffect(
    () => () => {
      // Leaving the dialog ends the sign-in: nothing keeps it open behind the page.
      const held = live.current;
      live.current = null;
      if (held !== null)
        void held.terminal
          .close()
          .catch(() => undefined)
          .finally(held.dispose);
    },
    [],
  );
  // The terminal printed something, or ended: its stage may have moved (the link, the prompt, the code's answer).
  useEffect(() => {
    if (current === null) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (): void => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void client.invalidateQueries({ queryKey: signInProgressKey(account.id, current.view.id) });
      }, OUTPUT_SETTLE_MS);
    };
    const unsubscribe = current.terminal.output.subscribe(refresh);
    const offExit = current.terminal.onExit(() => {
      refresh();
      void client.invalidateQueries({ queryKey: signInStateKeyFor(harnessId, account.id) });
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
      offExit();
    };
  }, [current, client, account.id, harnessId]);
  // The sign-in finished: the badge asks Claude Code again.
  const stage = progress.data?.stage;
  useEffect(() => {
    if (stage === 'signed-in' || stage === 'signed-out') {
      void client.invalidateQueries({ queryKey: signInStateKeyFor(harnessId, account.id) });
      void client.invalidateQueries({ queryKey: ['chat-harnesses'] });
    }
  }, [stage, client, account.id, harnessId]);

  const stop = async (): Promise<void> => {
    const held = live.current;
    live.current = null;
    setCurrent(null);
    // A close the page no longer waits for (it left) is nobody's error: the server ends the terminal either way.
    if (held !== null)
      await held.terminal
        .close()
        .catch(() => undefined)
        .finally(held.dispose);
  };
  const start = async (action: OpenClaudeSignInTerminalRequest['action']): Promise<void> => {
    await stop();
    const view = await open.mutateAsync(action);
    // A terminal id seen before (a server that reuses one) starts from nothing, never from the last attempt's answer.
    client.removeQueries({ queryKey: signInProgressKey(account.id, view.id) });
    const link = createTerminalLink(api);
    const { terminal } = followTerminal(createRealtimeTransport(link), view, () =>
      signIn.close(account.id, view.id).then(() => undefined),
    );
    const held: Open = { view, action, terminal, dispose: link.dispose };
    live.current = held;
    setCurrent(held);
  };
  return (
    <Stack gap="3">
      <Inline gap="2" wrap>
        <Button
          size="sm"
          icon="terminal"
          loading={open.isPending && open.variables === 'sign-in'}
          onClick={() => void start('sign-in').catch(() => undefined)}
        >
          {t('aiAccounts.claude.signIn.start', words)}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          loading={open.isPending && open.variables === 'sign-out'}
          onClick={() => void start('sign-out').catch(() => undefined)}
        >
          {t('aiAccounts.claude.signIn.signOut')}
        </Button>
        {current === null ? null : (
          <Button size="sm" variant="ghost" onClick={() => void stop()}>
            {t('aiAccounts.claude.signIn.stop')}
          </Button>
        )}
      </Inline>
      {current === null ? null : (
        <SignInProxy
          key={current.view.id}
          signIn={signIn}
          accountId={account.id}
          terminalId={current.view.id}
          action={current.action}
          progress={progress}
          onTryAgain={() => void start(current.action).catch(() => undefined)}
        />
      )}
      {current === null ? null : (
        <Disclosure
          key={`terminal-${current.view.id}`}
          showLabel={t('aiAccounts.claude.signIn.proxy.showTerminal')}
          hideLabel={t('aiAccounts.claude.signIn.proxy.hideTerminal')}
          lazy
        >
          <Stack gap="2">
            <Text size="sm" tone="muted">
              {t('aiAccounts.claude.signIn.proxy.terminalNote', words)}
            </Text>
            <Terminal
              key={current.terminal.id}
              label={t('aiAccounts.claude.signIn.terminal', {
                ...words,
                label: t('aiAccounts.claude.data', { value: account.label }),
              })}
              source={current.terminal.output}
              initialOutput={current.terminal.scrollback()}
              onInput={(data) => {
                current.terminal.input(data);
              }}
              onResize={({ cols, rows }) => {
                current.terminal.resize(cols, rows);
              }}
            />
          </Stack>
        </Disclosure>
      )}
    </Stack>
  );
}
