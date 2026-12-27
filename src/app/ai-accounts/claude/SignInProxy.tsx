/**
 * The sign-in card's proxy of Claude Code's terminal (2026-11-24): the stage in words, the link Claude Code printed (a button that opens it, and the link as
 * text to copy), and a plain field for the code Anthropic's page shows. A plain field takes Ctrl+V, a right click's
 * Paste, a phone keyboard and dictation in every browser and in the desktop window alike; the Paste button is there
 * only where the platform can read the clipboard, and falls back to the field when the browser refuses.
 *
 * A device-code sign-in (Codex's `codex login --device-auth`: the progress carries `deviceCode`) asks for nothing back:
 * the card shows the link and the one-time code to enter on that page, with a copy button, and no field; the CLI signs
 * in by itself once the code is entered there.
 *
 * The code goes to the server (`sendClaudeSignInCode`, or a harness's `sendChatHarnessSignInCode`), which types it into
 * the harness's CLI. It is not kept here once it was
 * taken: the field is cleared when the send succeeds, and kept when it is refused (so it need not be copied again).
 */
import {
  Button,
  Callout,
  CopyField,
  Form,
  Inline,
  Stack,
  StateView,
  StatusLine,
  Text,
  TextField,
  type FormFieldError,
  type StatusSpec,
} from '@cuckcode/ui';
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import type { ClaudeSignInProgress, Id } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody, toAsyncState } from '../../shell/index.ts';
import { harnessWords, type SignInApi } from './sign-in-api.ts';
import { signInProgressKey } from './sign-in-progress.ts';

/** What a code may hold (the server checks the same): letters, digits and `-._~#=+/:`, 4 to 2,048 of them. */
const CODE_SHAPE = /^[A-Za-z0-9._~#=+/:-]{4,2048}$/;
/** How long the Paste button waits for the clipboard before pointing to the field instead. */
const PASTE_WAIT_MS = 5_000;

type Stage = ClaudeSignInProgress['stage'];
const TONE = {
  starting: 'neutral',
  'waiting-for-code': 'accent',
  checking: 'neutral',
  'signed-in': 'success',
  'signed-out': 'success',
  failed: 'danger',
  unreadable: 'warning',
} as const satisfies Record<Stage, StatusSpec['tone']>;

interface Props {
  /** Which harness's sign-in this is (its name and its provider's, in the words): Claude Code by default. */
  readonly signIn: SignInApi;
  readonly accountId: Id;
  readonly terminalId: Id;
  readonly action: ClaudeSignInProgress['action'];
  readonly progress: UseQueryResult<ClaudeSignInProgress>;
  readonly onTryAgain: () => void;
}

export function SignInProxy({ signIn, accountId, terminalId, action, progress, onTryAgain }: Props) {
  const t = useCopy();
  const words = harnessWords(signIn.harness);
  return (
    <StateView
      label={t('aiAccounts.claude.signIn.proxy.region', words)}
      state={toAsyncState(
        { status: progress.status, data: progress.data, error: progress.error },
        () => void progress.refetch(),
      )}
      errorTitle={t('aiAccounts.claude.signIn.proxy.unreadable', words)}
    >
      {(shown) => (
        <Shown
          signIn={signIn}
          accountId={accountId}
          terminalId={terminalId}
          action={action}
          shown={shown}
          onTryAgain={onTryAgain}
        />
      )}
    </StateView>
  );
}

function statusOf(
  t: ReturnType<typeof useCopy>,
  shown: ClaudeSignInProgress,
  words: ReturnType<typeof harnessWords>,
): StatusSpec {
  const label: CopyText =
    shown.stage === 'waiting-for-code' && deviceCodeOf(shown) !== null
      ? t('aiAccounts.claude.signIn.proxy.deviceWaiting')
      : t(`aiAccounts.claude.signIn.proxy.stage.${shown.stage}`, words);
  const busy = shown.stage === 'starting' || shown.stage === 'checking';
  return busy ? { tone: TONE[shown.stage], label, progress: null } : { tone: TONE[shown.stage], label };
}

/** The one-time code a device-code sign-in shows, when it is one (nothing to paste back then). */
const deviceCodeOf = (shown: ClaudeSignInProgress): string | null =>
  shown.deviceCode === undefined || shown.deviceCode === null || shown.deviceCode === '' ? null : shown.deviceCode;

function Shown({
  signIn,
  accountId,
  terminalId,
  action,
  shown,
  onTryAgain,
}: Omit<Props, 'progress'> & { readonly shown: ClaudeSignInProgress }) {
  const t = useCopy();
  const words = harnessWords(signIn.harness);
  const { platform } = useServices();
  const done = shown.stage === 'signed-in' || shown.stage === 'signed-out';
  const deviceCode = action === 'sign-in' ? deviceCodeOf(shown) : null;
  return (
    <Stack gap="3">
      <StatusLine status={statusOf(t, shown, words)} />
      {shown.url === null || done ? null : (
        <Stack gap="2">
          <Inline gap="2" wrap>
            <Button
              size="sm"
              icon="externalLink"
              iconPosition="end"
              onClick={() => {
                if (shown.url !== null) void platform.openExternal(shown.url);
              }}
            >
              {t('aiAccounts.claude.signIn.proxy.open')}
            </Button>
          </Inline>
          <CopyField
            label={t('aiAccounts.claude.signIn.proxy.link')}
            description={
              deviceCode === null
                ? t('aiAccounts.claude.signIn.proxy.linkDescription', words)
                : t('aiAccounts.claude.signIn.proxy.deviceLinkDescription', words)
            }
            value={shown.url}
            copiedMessage={t('aiAccounts.claude.signIn.proxy.linkCopied')}
          />
          {deviceCode === null ? null : (
            <CopyField
              label={t('aiAccounts.claude.signIn.proxy.deviceCode')}
              description={t('aiAccounts.claude.signIn.proxy.deviceCodeDescription', words)}
              value={deviceCode}
              copiedMessage={t('aiAccounts.claude.signIn.proxy.deviceCodeCopied')}
            />
          )}
        </Stack>
      )}
      {action === 'sign-in' && shown.stage === 'waiting-for-code' && deviceCode === null ? (
        <CodeForm signIn={signIn} accountId={accountId} terminalId={terminalId} />
      ) : null}
      {shown.stage === 'signed-in' ? (
        <Callout tone="success" title={t('aiAccounts.claude.signIn.proxy.signedInTitle')}>
          {t('aiAccounts.claude.signIn.proxy.signedIn', words)}
        </Callout>
      ) : null}
      {shown.stage === 'signed-out' ? (
        <Callout tone="success">{t('aiAccounts.claude.signIn.proxy.signedOut', words)}</Callout>
      ) : null}
      {shown.stage === 'unreadable' ? (
        <Callout tone="warning">{t('aiAccounts.claude.signIn.proxy.unreadableNote', words)}</Callout>
      ) : null}
      {shown.stage === 'failed' ? (
        <Callout tone="danger" title={t('aiAccounts.claude.signIn.proxy.failedTitle')}>
          <Stack gap="2">
            <Text size="sm">
              {shown.exitCode === null
                ? t('aiAccounts.claude.signIn.proxy.failed', words)
                : t('aiAccounts.claude.signIn.proxy.failedExit', { ...words, code: String(shown.exitCode) })}
            </Text>
            <Inline gap="2" wrap>
              <Button size="sm" variant="secondary" icon="regenerate" onClick={onTryAgain}>
                {t('aiAccounts.claude.signIn.proxy.tryAgain')}
              </Button>
            </Inline>
          </Stack>
        </Callout>
      ) : null}
      {shown.lines.length === 0 ? null : (
        <Stack gap="1">
          <Text size="sm" tone="muted">
            {t('aiAccounts.claude.signIn.proxy.saying', words)}
          </Text>
          {shown.lines.map((line, index) => (
            // Lines carry no id and may repeat: their place on the screen is part of the key.
            <Text key={`${String(index)}:${line}`} size="sm" tone="subtle">
              {t('aiAccounts.claude.data', { value: line })}
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function CodeForm({
  signIn,
  accountId,
  terminalId,
}: {
  readonly signIn: SignInApi;
  readonly accountId: Id;
  readonly terminalId: Id;
}) {
  const t = useCopy();
  const words = harnessWords(signIn.harness);
  const { platform } = useServices();
  const client = useQueryClient();
  const fieldId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [pasteRefused, setPasteRefused] = useState(false);
  const send = useMutation({
    mutationFn: (value: string) => signIn.sendCode(accountId, terminalId, value),
    onSuccess: (answer) => {
      setCode('');
      client.setQueryData(signInProgressKey(accountId, terminalId), answer);
    },
    onError: (error: unknown) => {
      const shape = toApiErrorBody(error).code === 'validation';
      setErrors([
        {
          fieldId,
          message: shape
            ? t('aiAccounts.claude.signIn.proxy.refused.shape')
            : t('aiAccounts.claude.signIn.proxy.refused.other', words),
        },
      ]);
    },
  });
  const submit = (): void => {
    const value = code.trim();
    if (!CODE_SHAPE.test(value)) {
      setErrors([{ fieldId, message: t('aiAccounts.claude.signIn.proxy.refused.shape') }]);
      return;
    }
    setErrors([]);
    send.mutate(value);
  };
  const canRead = platform.readClipboardText !== undefined;
  const error = errors[0]?.message;
  return (
    <Form label={t('aiAccounts.claude.signIn.proxy.form')} onSubmit={submit} errors={errors} summaryHeadingLevel={3}>
      <Stack gap="2">
        <TextField
          id={fieldId}
          ref={field}
          label={t('aiAccounts.claude.signIn.proxy.code')}
          description={t('aiAccounts.claude.signIn.proxy.codeDescription', words)}
          value={code}
          onChange={(value) => {
            setCode(value);
            setPasteRefused(false);
          }}
          autoComplete="off"
          required
          {...(error === undefined ? {} : { error })}
        />
        {pasteRefused ? (
          <Text size="sm" tone="muted">
            {t('aiAccounts.claude.signIn.proxy.pasteRefused')}
          </Text>
        ) : null}
        <Inline gap="2" wrap>
          <Button type="submit" size="sm" loading={send.isPending}>
            {t('aiAccounts.claude.signIn.proxy.send')}
          </Button>
          {canRead ? (
            <Button
              size="sm"
              variant="secondary"
              icon="copy"
              onClick={() => {
                // Read inside the click (browsers allow it only in a gesture); a refusal, or a prompt nobody answers,
                // falls back to the field.
                const read = platform.readClipboardText?.() ?? Promise.resolve(null);
                const late = new Promise<null>((resolve) => {
                  setTimeout(() => {
                    resolve(null);
                  }, PASTE_WAIT_MS);
                });
                void Promise.race([read.catch(() => null), late]).then((text) => {
                  if (text === null) {
                    setPasteRefused(true);
                    field.current?.focus();
                    return;
                  }
                  setCode(text.trim());
                  field.current?.focus();
                });
              }}
            >
              {t('aiAccounts.claude.signIn.proxy.paste')}
            </Button>
          ) : null}
        </Inline>
      </Stack>
    </Form>
  );
}
