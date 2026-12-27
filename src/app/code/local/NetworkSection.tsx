/**
 * Settings › Open on my network (A1.20; capability `code.localMode`, desktop only; contributed through
 * src/app/shell/settings-sections.ts). The desktop app can serve its page on the person's own network so a phone on
 * the same Wi-Fi opens it. Off by default. Turning it on asks for one password (no accounts); skipping it is allowed
 * and discouraged, and the warning that anyone on the Wi-Fi can open the page is always on screen.
 *
 * It talks to the local engine's own control route (`/v1/lan`) with the launch token the desktop hands over: that
 * route answers the desktop app only, never a phone that signed in to the page. On the served page itself the section
 * is a small "Password" card instead (2026-11-19, ./PagePassword.tsx): the page may change its password, and
 * nothing else of its door.
 *
 * L.17: the person picks the network (every interface with its address; a Docker, WSL or VM bridge is marked and
 * never picked for them); it says when the page turned itself off because the computer moved to another network;
 * and while it is on with no password, a callout strongly recommends one (allowed, never blocked: nothing is capped
 * without one). The page is HTTPS with the app's pinned certificate: a QR code of its address and the fingerprint a
 * phone checks, and plain HTTP only by the person's explicit choice, with its warning (./NetworkTls.tsx).
 *
 * The password row says where the stored password came from (set here, or a served instance's start-up settings),
 * and on a served instance one line says that a password set here survives a restart and how to reset a forgotten one
 * (server/core/lan/controller.ts › the start-up password seeds, never overwrites).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import type { LanPatch, LanStatus, PlatformLocalEngine } from '../../../platform/index.ts';
import {
  Button,
  Callout,
  FormDialog,
  Inline,
  PasswordField,
  RadioGroup,
  SettingRow,
  StateView,
  Switch,
  Text,
  useConfirm,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/async-state.ts';
import { NetworkTls } from './NetworkTls.tsx';
import { PagePassword } from './PagePassword.tsx';

const KEY = ['local-mode', 'lan'] as const;
const MIN_LENGTH = 8;
const FIELDS = { password: 'lan-password', repeat: 'lan-password-repeat', network: 'lan-interface' } as const;

export function NetworkSection() {
  const t = useCopy();
  const { localEngine: engine, lanPage } = useServices().platform;
  if (engine === undefined) {
    // The served page itself: its one change to its own door is the password (./PagePassword.tsx).
    if (lanPage !== undefined) return <PagePassword lanPage={lanPage} />;
    return (
      <SettingRow>
        <Text tone="muted">{t('localMode.network.notHere')}</Text>
      </SettingRow>
    );
  }
  return <Network engine={engine} />;
}

function Network({ engine }: { readonly engine: PlatformLocalEngine }) {
  const t = useCopy();
  const { os } = useServices().platform;
  const toast = useToast();
  const confirm = useConfirm();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<'turn-on' | 'change' | null>(null);
  const status = useQuery({ queryKey: KEY, queryFn: () => engine.lan() });
  const apply = useMutation({
    mutationFn: (patch: LanPatch) => engine.lan(patch),
    onSuccess: (next) => {
      client.setQueryData(KEY, next);
      setDialog(null);
    },
    onError: () => {
      toast.show({ title: t('localMode.network.saveFailed'), tone: 'danger' });
    },
  });
  const state = toAsyncState(status, () => {
    void status.refetch();
  });

  const turnOff = () => {
    apply.mutate({ enabled: false });
  };
  const skip = async () => {
    const yes = await confirm({
      title: t('localMode.network.skipConfirm.title'),
      description: t('localMode.network.skipConfirm.description'),
      confirmLabel: t('localMode.network.skipConfirm.confirm'),
      cancelLabel: t('localMode.network.skipConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) apply.mutate({ enabled: true, skipPassword: true });
  };
  const removePassword = async () => {
    const yes = await confirm({
      title: t('localMode.network.removeConfirm.title'),
      description: t('localMode.network.removeConfirm.description'),
      confirmLabel: t('localMode.network.removeConfirm.confirm'),
      cancelLabel: t('localMode.network.removeConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) apply.mutate({ skipPassword: true });
  };

  return (
    <>
      <SettingRow>
        <Text tone="muted">{t('localMode.network.intro')}</Text>
      </SettingRow>
      <SettingRow>
        <Text weight="semibold">{t('localMode.network.warning')}</Text>
      </SettingRow>
      <StateView state={state} label={t('localMode.network.title')}>
        {(lan) => (
          <>
            <SettingRow>
              <Switch
                label={t('localMode.network.switchLabel')}
                description={
                  lan.running && lan.url !== null
                    ? t('localMode.network.on', { url: lan.url })
                    : t('localMode.network.off')
                }
                checked={lan.enabled}
                disabled={apply.isPending}
                onChange={(on) => {
                  if (on) setDialog('turn-on');
                  else turnOff();
                }}
              />
            </SettingRow>
            {lan.problem !== null && (lan.enabled || lan.problem === 'network-changed') ? (
              <SettingRow>
                <Text tone="muted">{t(`localMode.network.problem.${lan.problem}`)}</Text>
              </SettingRow>
            ) : null}
            {lan.warnings.includes('no-password') ? (
              <SettingRow>
                <Callout tone="danger">{t('localMode.network.noPasswordWarning')}</Callout>
              </SettingRow>
            ) : null}
            {lan.enabled && os === 'windows' ? (
              <SettingRow>
                <Text tone="muted">{t('localMode.network.windowsFirewall')}</Text>
              </SettingRow>
            ) : null}
            <NetworkTls
              lan={lan}
              disabled={apply.isPending}
              onPlainHttp={(plainHttp) => {
                apply.mutate({ plainHttp });
              }}
            />
            <SettingRow>
              <InterfacePicker
                lan={lan}
                disabled={apply.isPending}
                onPick={(name) => {
                  apply.mutate({ interface: name });
                }}
              />
            </SettingRow>
            {lan.enabled ? (
              <SettingRow>
                <Inline gap="2" align="center" wrap>
                  <Text tone="muted">
                    {lan.passwordSet ? t('localMode.network.passwordSet') : t('localMode.network.noPassword')}
                  </Text>
                  {lan.passwordSource === null ? null : (
                    <Text tone="muted">{t(`localMode.network.passwordSource.${lan.passwordSource}`)}</Text>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDialog('change');
                    }}
                  >
                    {lan.passwordSet ? t('localMode.network.changePassword') : t('localMode.network.setPassword')}
                  </Button>
                  {/* By account the page always has its password: there is nothing to remove. */}
                  {lan.passwordSet && lan.passwordSource !== 'account' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void removePassword();
                      }}
                    >
                      {t('localMode.network.removePassword')}
                    </Button>
                  ) : null}
                </Inline>
              </SettingRow>
            ) : null}
            {lan.served ? (
              <SettingRow>
                <Text tone="muted">{t('localMode.network.servedReset')}</Text>
              </SettingRow>
            ) : null}
          </>
        )}
      </StateView>
      {dialog === null ? null : (
        <PasswordDialog
          turningOn={dialog === 'turn-on'}
          pending={apply.isPending}
          onClose={() => {
            setDialog(null);
          }}
          onPassword={(password) => {
            apply.mutate({ ...(dialog === 'turn-on' ? { enabled: true } : {}), password });
          }}
          onSkip={() => {
            void skip();
          }}
        />
      )}
    </>
  );
}

/** The network to share on: every interface with its address; virtual and non-private ones say why. */
function InterfacePicker({
  lan,
  disabled,
  onPick,
}: {
  readonly lan: LanStatus;
  readonly disabled: boolean;
  readonly onPick: (name: string) => void;
}) {
  const t = useCopy();
  if (lan.interfaces.length === 0) return <Text tone="muted">{t('localMode.network.interface.none')}</Text>;
  // One choice per interface (an interface with two addresses is listed once, by its first).
  const unique = lan.interfaces.filter((i, index) => lan.interfaces.findIndex((j) => j.name === i.name) === index);
  const options = unique.map((i) => ({
    value: i.name,
    label: t('localMode.network.interface.option', { name: i.name, address: i.address }),
    description: !i.private
      ? t('localMode.network.interface.notPrivate')
      : i.virtual
        ? t('localMode.network.interface.virtual')
        : t('localMode.network.interface.network', { network: i.network }),
    disabled: !i.private,
  }));
  return (
    <RadioGroup
      id={FIELDS.network}
      label={t('localMode.network.interface.label')}
      description={t('localMode.network.interface.description')}
      value={lan.interface}
      options={options}
      disabled={disabled}
      onChange={onPick}
    />
  );
}

function PasswordDialog({
  turningOn,
  pending,
  onClose,
  onPassword,
  onSkip,
}: {
  readonly turningOn: boolean;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onPassword: (password: string) => void;
  readonly onSkip: () => void;
}) {
  const t = useCopy();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const finish = () => {
    setPassword('');
    setRepeat('');
    onClose();
  };
  const submit = () => {
    const found: FormFieldError[] = [];
    if (password.length < MIN_LENGTH)
      found.push({ fieldId: FIELDS.password, message: t('localMode.network.dialog.tooShort') });
    else if (password !== repeat)
      found.push({ fieldId: FIELDS.repeat, message: t('localMode.network.dialog.mismatch') });
    setErrors(found);
    if (found.length === 0) onPassword(password);
  };
  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const passwordError = errorOf(FIELDS.password);
  const repeatError = errorOf(FIELDS.repeat);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
      title={t('localMode.network.dialog.title')}
      description={t('localMode.network.dialog.description')}
      submitLabel={turningOn ? t('localMode.network.dialog.submit') : t('localMode.network.dialog.submitChange')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
      size="md"
    >
      <PasswordField
        id={FIELDS.password}
        autoComplete="new-password"
        label={t('localMode.network.dialog.password')}
        description={t('localMode.network.dialog.passwordDescription')}
        value={password}
        onChange={setPassword}
        required
        {...(passwordError === undefined ? {} : { error: passwordError })}
      />
      <PasswordField
        id={FIELDS.repeat}
        autoComplete="new-password"
        label={t('localMode.network.dialog.confirm')}
        value={repeat}
        onChange={setRepeat}
        required
        {...(repeatError === undefined ? {} : { error: repeatError })}
      />
      {turningOn ? (
        <Button variant="ghost" size="sm" onClick={onSkip}>
          {t('localMode.network.dialog.skip')}
        </Button>
      ) : null}
    </FormDialog>
  );
}

export const Component = NetworkSection;
