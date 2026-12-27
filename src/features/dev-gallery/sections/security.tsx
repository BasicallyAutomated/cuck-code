/**
 * The "Security" gallery section, made by pnpm new:component --section security: account security's parts (QR code,
 * secret key, recovery codes, the authenticator set-up, a method row, devices and sessions, sign-ins, passkeys, the
 * re-authentication dialog and the CAPTCHA slot), with sample data from the gallery copy and fixed timestamps (stable
 * screenshots).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AuthenticatorSetup,
  Button,
  CaptchaSlot,
  DeviceRow,
  Grid,
  Inline,
  LoginEventList,
  LoginEventRow,
  PasskeyList,
  PasskeyRow,
  QrCode,
  ReauthDialog,
  RecoveryCodeGrid,
  RecoveryCodeList,
  RowList,
  SecretKeyField,
  SecurityMethodRow,
  SessionList,
  Stack,
  Text,
  type CaptchaWidgetHost,
  type DeviceSessionItem,
  type LoginEventItem,
  type PasskeyItem,
  type ReauthMethodValue,
} from '@cuckcode/ui';

const noop = (): void => undefined;
const SECRET = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU';
const CODES = [
  'h7k2m-9xq4p',
  'w3n8r-2cv6t',
  'p5d9j-k4m7a',
  'y2b6s-8fh3n',
  'c9t4w-6gq2e',
  'm8r3x-5jv7k',
  'f4a7p-3nd9s',
  'q6e2h-7wb5c',
  'u9k5n-2tz8m',
  'g3s8d-4ry6w',
];
const AT = {
  now: '2026-09-30T15:00:00.000Z',
  hoursAgo: '2026-09-30T13:00:00.000Z',
  yesterday: '2026-09-29T12:00:00.000Z',
  twoDays: '2026-09-28T15:00:00.000Z',
  lastWeek: '2026-09-24T15:00:00.000Z',
  lastMonth: '2026-08-21T15:00:00.000Z',
} as const;

const sample = () => {
  const s = sampleText;
  return {
    uri: `otpauth://totp/${encodeURIComponent(s('issuer'))}:${encodeURIComponent(s('account'))}?secret=${SECRET}&issuer=${encodeURIComponent(s('issuer'))}`,
    mac: { kind: 'desktop', os: s('macos'), client: s('chrome') } as const,
    desktop: { kind: 'desktop', os: s('windows'), client: s('desktopApp') } as const,
    stranger: { kind: 'desktop', os: s('linux'), client: s('firefox') } as const,
    phone: { kind: 'mobile', os: s('iphone'), client: null } as const,
    berlin: { city: s('berlin'), country: s('germany') },
    lisbon: { city: s('lisbon'), country: s('portugal') },
    saoPaulo: { city: s('saoPaulo'), country: s('brazil') },
  };
};

function sampleText(key: keyof typeof SAMPLE_KEYS): string {
  return t(SAMPLE_KEYS[key]);
}

const SAMPLE_KEYS = {
  issuer: 'gallery.security.sample.issuer',
  account: 'gallery.security.sample.account',
  chrome: 'gallery.security.sample.chrome',
  macos: 'gallery.security.sample.macos',
  desktopApp: 'gallery.security.sample.desktopApp',
  windows: 'gallery.security.sample.windows',
  firefox: 'gallery.security.sample.firefox',
  linux: 'gallery.security.sample.linux',
  iphone: 'gallery.security.sample.iphone',
  berlin: 'gallery.security.sample.berlin',
  germany: 'gallery.security.sample.germany',
  lisbon: 'gallery.security.sample.lisbon',
  portugal: 'gallery.security.sample.portugal',
  saoPaulo: 'gallery.security.sample.saoPaulo',
  brazil: 'gallery.security.sample.brazil',
} as const;

function sessions(): readonly DeviceSessionItem[] {
  const d = sample();
  return [
    { id: 'phone', device: d.phone, app: 'ios', location: d.berlin, lastActiveAt: AT.yesterday, current: false },
    { id: 'mac', device: d.mac, app: 'web', location: d.berlin, lastActiveAt: AT.now, current: true },
    { id: 'desktop', device: d.desktop, app: 'desktop', location: d.lisbon, lastActiveAt: AT.hoursAgo, current: false },
    {
      id: 'unknown',
      device: { kind: 'unknown', os: null, client: null },
      app: 'other',
      location: null,
      lastActiveAt: AT.lastWeek,
      current: false,
    },
  ];
}

function events(): readonly LoginEventItem[] {
  const d = sample();
  const base = { secondFactor: null, app: 'web', current: false } as const;
  return [
    {
      ...base,
      id: 'current',
      at: AT.twoDays,
      result: 'success',
      method: 'password',
      device: d.mac,
      location: d.berlin,
      current: true,
    },
    {
      ...base,
      id: 'passkey',
      at: AT.yesterday,
      result: 'success',
      method: 'passkey',
      device: d.phone,
      app: 'ios',
      location: d.berlin,
    },
    {
      ...base,
      id: 'blocked',
      at: AT.twoDays,
      result: 'blocked',
      method: 'password',
      device: d.stranger,
      location: d.saoPaulo,
    },
    {
      ...base,
      id: 'failed',
      at: AT.lastWeek,
      result: 'failed',
      method: 'password',
      device: d.stranger,
      location: d.saoPaulo,
    },
    {
      ...base,
      id: 'second',
      at: AT.lastWeek,
      result: 'second-factor',
      method: 'password',
      secondFactor: 'totp',
      device: d.desktop,
      app: 'desktop',
      location: d.lisbon,
    },
    {
      ...base,
      id: 'recovery',
      at: AT.lastMonth,
      result: 'success',
      method: 'password',
      secondFactor: 'recovery-code',
      device: d.desktop,
      app: 'desktop',
      location: null,
    },
  ];
}

const macbook = (): PasskeyItem => ({
  id: 'macbook',
  name: t('gallery.security.sample.macbook'),
  authenticator: t('gallery.security.sample.icloud'),
  synced: true,
  createdAt: AT.lastMonth,
  lastUsedAt: AT.yesterday,
});

function passkeys(): readonly PasskeyItem[] {
  return [
    macbook(),
    {
      id: 'key',
      name: t('gallery.security.sample.securityKey'),
      authenticator: null,
      synced: false,
      createdAt: AT.lastMonth,
      lastUsedAt: null,
    },
  ];
}

/** A stand-in vendor widget: a line of text drawn into the slot, as a vendor's script would. */
const SAMPLE_WIDGET: CaptchaWidgetHost = {
  mount: (element) => {
    const box = document.createElement('span');
    box.textContent = t('gallery.security.captchaSlot.widget');
    element.append(box);
    return () => {
      box.remove();
    };
  },
};

const REAUTH_METHODS: readonly ReauthMethodValue[] = ['password', 'passkey', 'totp'];

function ReauthDemo() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [confirmed, setConfirmed] = useState<ReauthMethodValue | null>(null);
  const done = (method: ReauthMethodValue): void => {
    setConfirmed(method);
    setError(false);
    setOpen(false);
  };
  return (
    <Stack gap="2" align="start">
      <Button
        icon="security"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('gallery.security.reauthDialog.open')}
      </Button>
      {confirmed === null ? null : (
        <Text size="sm" tone="muted">
          {t('gallery.security.reauthDialog.confirmed', { method: t(`ui.reauthDialog.methods.${confirmed}`) })}
        </Text>
      )}
      <ReauthDialog
        open={open}
        onOpenChange={setOpen}
        methods={REAUTH_METHODS}
        onPassword={(password) => {
          // The sample refuses a short password, to show the refusal.
          if (password.length < 4) setError(true);
          else done('password');
        }}
        onCode={() => {
          done('totp');
        }}
        onPasskey={() => {
          done('passkey');
        }}
        {...(error ? { error: t('gallery.security.reauthDialog.wrong') } : {})}
      />
    </Stack>
  );
}

export function SecuritySection() {
  const d = sample();
  return (
    <GallerySection name="security" title={t('gallery.security.title')}>
      <Specimen caption={t('gallery.security.qrCode.caption')}>
        <Inline gap="4" align="end" wrap>
          <QrCode value={d.uri} label={t('gallery.security.qrCode.label')} size="sm" />
          <QrCode value={d.uri} label={t('gallery.security.qrCode.label')} />
          <QrCode value={d.uri} label={t('gallery.security.qrCode.label')} size="lg" />
        </Inline>
      </Specimen>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.security.secretKeyField.caption')}>
          <Stack gap="4">
            <SecretKeyField
              label={t('gallery.security.secretKeyField.label')}
              value={SECRET}
              description={t('gallery.security.secretKeyField.description')}
            />
            <SecretKeyField label={t('gallery.security.secretKeyField.codeLabel')} value="J7Q2K9" groupSize={0} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.security.recoveryCodeGrid.caption')}>
          <RecoveryCodeGrid
            label={t('gallery.security.recoveryCodeGrid.label')}
            codes={CODES}
            used={[CODES[1] ?? '', CODES[4] ?? '']}
          />
        </Specimen>
        <Specimen caption={t('gallery.security.recoveryCodeList.caption')}>
          <RecoveryCodeList
            label={t('gallery.security.recoveryCodeList.label')}
            codes={CODES}
            onDownload={noop}
            onRegenerate={noop}
          />
        </Specimen>
        <Specimen caption={t('gallery.security.authenticatorSetup.caption')}>
          <AuthenticatorSetup
            uri={d.uri}
            secret={SECRET}
            accountName={sampleText('account')}
            issuer={sampleText('issuer')}
            showKey
          />
        </Specimen>
      </Grid>
      <Specimen caption={t('gallery.security.securityMethodRow.caption')}>
        <Stack gap="4">
          <SecurityMethodRow
            icon="security"
            title={t('gallery.security.securityMethodRow.label')}
            description={t('gallery.security.securityMethodRow.description')}
            status={{ tone: 'success', label: t('gallery.security.securityMethodRow.on') }}
            meta={[
              { id: 'since', label: t('gallery.security.securityMethodRow.since'), time: AT.lastMonth },
              { id: 'codes', label: t('gallery.security.securityMethodRow.codesLeft') },
            ]}
            actionsLabel={t('gallery.security.securityMethodRow.actions')}
            actions={[
              { id: 'codes', label: t('gallery.security.securityMethodRow.newCodes'), onSelect: noop },
              { id: 'off', label: t('gallery.security.securityMethodRow.turnOff'), variant: 'danger', onSelect: noop },
            ]}
          />
          <SecurityMethodRow
            icon="security"
            title={t('gallery.security.securityMethodRow.label')}
            description={t('gallery.security.securityMethodRow.description')}
            status={{ tone: 'neutral', label: t('gallery.security.securityMethodRow.off') }}
            actions={[
              {
                id: 'set-up',
                label: t('gallery.security.securityMethodRow.setUp'),
                variant: 'primary',
                onSelect: noop,
              },
            ]}
          />
        </Stack>
      </Specimen>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.security.deviceRow.caption')}>
          <RowList label={t('gallery.security.sessionList.label')}>
            {sessions()
              .filter((session) => session.id !== 'phone')
              .map((session) => (
                <DeviceRow key={session.id} session={session} onSignOut={noop} />
              ))}
          </RowList>
        </Specimen>
        <Specimen caption={t('gallery.security.sessionList.caption')}>
          <SessionList
            label={t('gallery.security.sessionList.label')}
            sessions={sessions()}
            onSignOut={noop}
            onSignOutOthers={noop}
          />
        </Specimen>
        <Specimen caption={t('gallery.security.loginEventRow.caption')}>
          <RowList label={t('gallery.security.loginEventList.label')}>
            {events()
              .filter((event) => event.id === 'blocked')
              .map((event) => (
                <LoginEventRow key={event.id} event={event} onReport={noop} />
              ))}
          </RowList>
        </Specimen>
        <Specimen caption={t('gallery.security.loginEventList.caption')}>
          <LoginEventList label={t('gallery.security.loginEventList.label')} events={events()} onReport={noop} />
        </Specimen>
        <Specimen caption={t('gallery.security.passkeyRow.caption')}>
          <RowList label={t('gallery.security.passkeyList.label')}>
            <PasskeyRow passkey={macbook()} onRename={noop} onRemove={noop} />
          </RowList>
        </Specimen>
        <Specimen caption={t('gallery.security.passkeyList.caption')}>
          <Stack gap="6">
            <PasskeyList
              label={t('gallery.security.passkeyList.label')}
              passkeys={passkeys()}
              onRename={noop}
              onRemove={noop}
              onAdd={noop}
            />
            <PasskeyList label={t('gallery.security.passkeyList.emptyLabel')} passkeys={[]} onAdd={noop} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.security.reauthDialog.caption')}>
          <ReauthDemo />
        </Specimen>
        <Specimen caption={t('gallery.security.captchaSlot.caption')}>
          <CaptchaSlot
            label={t('ui.captchaSlot.label')}
            widget={SAMPLE_WIDGET}
            description={t('gallery.security.captchaSlot.note')}
            error={t('gallery.security.captchaSlot.error')}
          />
        </Specimen>
      </Grid>
      {/* @gen:specimens:security */}
    </GallerySection>
  );
}
