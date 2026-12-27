/**
 * Settings › Open on my network, its HTTPS part (L.17): the page is HTTPS with the app's own certificate, the one the
 * worker gateway pins (L.18), so a phone opens it by scanning a QR code of its address and trusts it by checking the
 * certificate's SHA-256 fingerprint, shown here, against what the phone's browser shows. No authority vouches for
 * the certificate, so the phone warns once; the fingerprint is how the person knows the warning is about THIS app.
 *
 * Plain HTTP is the person's explicit choice, behind a confirm that says the password then crosses in clear; while
 * it is chosen, the danger callout says so and offers the way back.
 */
import type { LanStatus } from '../../../platform/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Callout, CopyField, QrCode, SettingRow, Stack, Text, useConfirm } from '@cuckcode/ui';

export function NetworkTls({
  lan,
  disabled,
  onPlainHttp,
}: {
  readonly lan: LanStatus;
  readonly disabled: boolean;
  /** Force plain HTTP (true) or go back to HTTPS (false). */
  readonly onPlainHttp: (plain: boolean) => void;
}) {
  const t = useCopy();
  const confirm = useConfirm();
  if (!lan.enabled) return null;
  if (!lan.tls) {
    return (
      <SettingRow>
        <Stack gap="2">
          <Callout tone="danger">{t('localMode.network.plainHttp')}</Callout>
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onPlainHttp(false);
            }}
          >
            {t('localMode.network.tls.backToHttps')}
          </Button>
        </Stack>
      </SettingRow>
    );
  }
  const forcePlain = async () => {
    const yes = await confirm({
      title: t('localMode.network.tls.plainConfirm.title'),
      description: t('localMode.network.tls.plainConfirm.description'),
      confirmLabel: t('localMode.network.tls.plainConfirm.confirm'),
      cancelLabel: t('localMode.network.tls.plainConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) onPlainHttp(true);
  };
  return (
    <>
      {lan.running && lan.url !== null ? (
        <SettingRow>
          <Stack gap="2">
            <Text tone="muted">{t('localMode.network.tls.scan')}</Text>
            <QrCode value={lan.url} label={t('localMode.network.tls.qrLabel', { url: lan.url })} size="sm" />
          </Stack>
        </SettingRow>
      ) : null}
      {lan.fingerprint !== null ? (
        <SettingRow>
          <Stack gap="2">
            <Text tone="muted">
              {lan.certificate === 'own' ? t('localMode.network.tls.own') : t('localMode.network.tls.check')}
            </Text>
            <CopyField
              label={t('localMode.network.tls.fingerprintLabel')}
              description={t('localMode.network.tls.fingerprintHint')}
              value={lan.fingerprint}
              copiedMessage={t('localMode.network.tls.copied')}
            />
          </Stack>
        </SettingRow>
      ) : null}
      <SettingRow>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => {
            void forcePlain();
          }}
        >
          {t('localMode.network.tls.usePlainHttp')}
        </Button>
      </SettingRow>
    </>
  );
}
