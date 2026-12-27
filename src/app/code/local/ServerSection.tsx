/**
 * Settings › Where this window works (docs/recipes/connect-the-desktop-app-to-a-server.md; capability
 * `code.localMode`, desktop only; contributed through src/app/shell/settings-sections.ts). The window works on this
 * computer (its own engine, the default) or on another computer running the app, such as a home server, which the
 * person can then also open from a phone or from another hub. It says which one the window is on, and how that is going.
 *
 * Connecting is two steps in one dialog: the address, whose certificate fingerprint the app reads without sending the
 * server anything; then the person compares that fingerprint with the one the server shows and gives its password.
 * The fingerprint is pinned: any other certificate is refused later, with a message, never accepted. The password is
 * sent once to sign in and never stored (src-tauri/src/remote.rs keeps the server's own session cookie). After a
 * connect or a disconnect the window reloads, because everything it shows comes from the other engine now.
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { PlatformRemoteServer, RemoteServerProbe, RemoteServerStatus } from '../../../platform/index.ts';
import {
  Button,
  Callout,
  CopyField,
  FormDialog,
  Inline,
  PasswordField,
  SettingRow,
  Stack,
  StateView,
  Text,
  TextField,
  useConfirm,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/async-state.ts';
import { afterConnectError, formatFingerprint, remoteErrorOf, serverActions, stateKey } from './server-choice.ts';

const KEY = ['local-mode', 'server'] as const;
/**
 * How often the section re-reads the relay's state while it is open and the window visible (a cheap local call;
 * closing its settings group unmounts it, which stops the reads).
 */
const REFRESH_MS = 15_000;
const FIELDS = { address: 'server-address', password: 'server-password' } as const;

type Reload = () => void;

export function ServerSection({ reload }: { readonly reload?: Reload }) {
  const t = useCopy();
  const server = useServices().platform.localEngine?.server;
  if (server === undefined) {
    return (
      <SettingRow>
        <Text tone="muted">{t('localMode.server.notHere')}</Text>
      </SettingRow>
    );
  }
  return (
    <Server
      server={server}
      reload={
        reload ??
        (() => {
          window.location.reload();
        })
      }
    />
  );
}

/**
 * The dialog's start: a new server (its address first, typed in when `address` is given: the server whose
 * certificate changed), or the chosen one again (its password only).
 */
export type DialogStart =
  | { readonly step: 'address'; readonly address?: string }
  | { readonly step: 'password'; readonly probe: RemoteServerProbe };

function Server({ server, reload }: { readonly server: PlatformRemoteServer; readonly reload: Reload }) {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<DialogStart | null>(null);
  const status = useQuery({
    queryKey: KEY,
    queryFn: () => server.status(),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  const disconnect = useMutation({
    mutationFn: () => server.disconnect(),
    onSuccess: reload,
    onError: () => {
      toast.show({ title: t('localMode.server.switchFailed'), tone: 'danger' });
    },
  });
  const state = toAsyncState(status, () => {
    void status.refetch();
  });
  const switchToThisComputer = async (url: string) => {
    const yes = await confirm({
      title: t('localMode.server.disconnectConfirm.title'),
      description: t('localMode.server.disconnectConfirm.description', { url }),
      confirmLabel: t('localMode.server.disconnectConfirm.confirm'),
      cancelLabel: t('localMode.server.disconnectConfirm.cancel'),
    });
    if (yes) disconnect.mutate();
  };

  return (
    <>
      <SettingRow>
        <Text tone="muted">{t('localMode.server.intro')}</Text>
      </SettingRow>
      <StateView state={state} label={t('localMode.server.title')}>
        {(current: RemoteServerStatus) => (
          <>
            <SettingRow>
              <Stack gap="2">
                <Text weight="semibold">
                  {current.mode === 'local'
                    ? t('localMode.server.onThisComputer')
                    : t('localMode.server.onServer', { url: current.url })}
                </Text>
                {current.mode === 'server' ? <ServerState status={current} /> : null}
              </Stack>
            </SettingRow>
            {current.mode === 'server' ? (
              <SettingRow>
                <CopyField
                  label={t('localMode.server.fingerprintLabel')}
                  description={t('localMode.server.fingerprintHint')}
                  value={formatFingerprint(current.fingerprint)}
                  copiedMessage={t('localMode.server.copied')}
                />
              </SettingRow>
            ) : null}
            <SettingRow>
              <Inline gap="2" align="center" wrap>
                {serverActions(current).map((action) => {
                  switch (action) {
                    case 'connect':
                    case 'connect-other':
                      return (
                        <Button
                          key={action}
                          variant={action === 'connect' ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => {
                            setDialog({ step: 'address' });
                          }}
                        >
                          {action === 'connect' ? t('localMode.server.connect') : t('localMode.server.connectOther')}
                        </Button>
                      );
                    case 'sign-in-again':
                      return current.mode === 'server' ? (
                        <Button
                          key={action}
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setDialog({
                              step: 'password',
                              probe: { url: current.url, fingerprint: current.fingerprint },
                            });
                          }}
                        >
                          {t('localMode.server.signInAgain')}
                        </Button>
                      ) : null;
                    case 'use-this-computer':
                      return current.mode === 'server' ? (
                        <Button
                          key={action}
                          variant="ghost"
                          size="sm"
                          disabled={disconnect.isPending}
                          onClick={() => {
                            void switchToThisComputer(current.url);
                          }}
                        >
                          {t('localMode.server.useThisComputer')}
                        </Button>
                      ) : null;
                  }
                })}
              </Inline>
            </SettingRow>
          </>
        )}
      </StateView>
      {dialog === null ? null : (
        <ConnectDialog
          server={server}
          start={dialog}
          onClose={() => {
            setDialog(null);
          }}
          onConnected={reload}
        />
      )}
    </>
  );
}

/** How the link to the server is going: a line, or a callout when the person must act. */
function ServerState({ status }: { readonly status: Extract<RemoteServerStatus, { mode: 'server' }> }) {
  const t = useCopy();
  const text = t(`localMode.server.state.${stateKey(status.state)}`);
  if (status.state === 'pin-mismatch') return <Callout tone="danger">{text}</Callout>;
  if (status.state === 'signed-out') return <Callout tone="warning">{text}</Callout>;
  return <Text tone="muted">{text}</Text>;
}

/** The connect dialog, also opened by the app's sign-in state (src/app/server-access/ServerAccessGate.tsx). */
export function ConnectDialog({
  server,
  start,
  onClose,
  onConnected,
}: {
  readonly server: PlatformRemoteServer;
  readonly start: DialogStart;
  readonly onClose: () => void;
  readonly onConnected: () => void;
}) {
  const t = useCopy();
  const [probe, setProbe] = useState<RemoteServerProbe | null>(start.step === 'password' ? start.probe : null);
  const [address, setAddress] = useState(start.step === 'password' ? start.probe.url : (start.address ?? ''));
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [pending, setPending] = useState(false);
  const [connected, setConnected] = useState(false);
  const fail = (fieldId: string, reason: unknown) => {
    setErrors([{ fieldId, message: t(`localMode.server.dialog.error.${remoteErrorOf(reason)}`) }]);
  };

  const check = () => {
    if (address.trim() === '') {
      fail(FIELDS.address, new Error('invalid-address'));
      return;
    }
    setPending(true);
    server.probe(address).then(
      (found) => {
        setProbe(found);
        setErrors([]);
        setPending(false);
      },
      (reason: unknown) => {
        fail(FIELDS.address, reason);
        setPending(false);
      },
    );
  };

  const connect = (pinned: RemoteServerProbe) => {
    if (password === '') {
      fail(FIELDS.password, new Error('wrong-password'));
      return;
    }
    setPending(true);
    server.connect(pinned.url, pinned.fingerprint, password).then(
      () => {
        setPassword('');
        setConnected(true);
        onConnected();
      },
      (reason: unknown) => {
        setPassword('');
        setPending(false);
        if (afterConnectError(remoteErrorOf(reason)) === 'address') {
          // The fingerprint shown is stale (the certificate changed): start again from the address.
          setProbe(null);
          fail(FIELDS.address, reason);
        } else fail(FIELDS.password, reason);
      },
    );
  };

  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const addressError = errorOf(FIELDS.address);
  const passwordError = errorOf(FIELDS.password);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) {
          setPassword('');
          onClose();
        }
      }}
      title={probe === null ? t('localMode.server.dialog.title') : t('localMode.server.dialog.trustTitle')}
      description={
        probe === null ? t('localMode.server.dialog.addressDescription') : t('localMode.server.dialog.trust')
      }
      submitLabel={probe === null ? t('localMode.server.dialog.check') : t('localMode.server.dialog.submit')}
      onSubmit={() => {
        if (probe === null) check();
        else connect(probe);
      }}
      errors={errors}
      pending={pending || connected}
      size="md"
    >
      {probe === null ? (
        <TextField
          id={FIELDS.address}
          type="url"
          autoComplete="off"
          label={t('localMode.server.dialog.address')}
          value={address}
          onChange={setAddress}
          required
          {...(addressError === undefined ? {} : { error: addressError })}
        />
      ) : (
        <>
          <Text weight="semibold">{t('localMode.server.onServer', { url: probe.url })}</Text>
          <CopyField
            label={t('localMode.server.dialog.fingerprint')}
            value={formatFingerprint(probe.fingerprint)}
            copiedMessage={t('localMode.server.copied')}
          />
          <PasswordField
            id={FIELDS.password}
            autoComplete="current-password"
            label={t('localMode.server.dialog.password')}
            description={t('localMode.server.dialog.passwordDescription')}
            value={password}
            onChange={setPassword}
            required
            {...(passwordError === undefined ? {} : { error: passwordError })}
          />
          {connected ? <Text tone="muted">{t('localMode.server.dialog.reloading')}</Text> : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={pending || connected}
            onClick={() => {
              setProbe(null);
              setPassword('');
              setErrors([]);
            }}
          >
            {t('localMode.server.dialog.back')}
          </Button>
        </>
      )}
    </FormDialog>
  );
}

export const Component = ServerSection;
