/**
 * AuthenticatorSetup — the steps (an ordered list), the QrCode of the `otpauth://` link beside them where there is
 * room, and a Disclosure ("Can't scan it? Enter a key") holding the SecretKeyField and the settings an app may ask
 * for (DescriptionList).
 */
import { t } from '../../adapters/strings.ts';
import type { AuthenticatorSetupProps } from '../../types.ts';
import { DescriptionList } from '../../DescriptionList/DescriptionList.tsx';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { QrCode } from '../QrCode/QrCode.tsx';
import { SecretKeyField } from '../SecretKeyField/SecretKeyField.tsx';
import styles from './AuthenticatorSetup.module.css';

const DEFAULT_DIGITS = 6;
const DEFAULT_PERIOD = 30;

export function AuthenticatorSetup({
  uri,
  secret,
  accountName,
  issuer,
  digits = DEFAULT_DIGITS,
  periodSeconds = DEFAULT_PERIOD,
  showKey = false,
}: AuthenticatorSetupProps) {
  const settings = [
    { id: 'account', term: t('ui.authenticatorSetup.account'), details: accountName },
    { id: 'type', term: t('ui.authenticatorSetup.type'), details: t('ui.authenticatorSetup.typeValue') },
    { id: 'digits', term: t('ui.authenticatorSetup.digits'), details: formatCount(digits) },
    {
      id: 'period',
      term: t('ui.authenticatorSetup.period'),
      details: t(`ui.authenticatorSetup.periodValue.${pluralForm(periodSeconds)}`, {
        count: formatCount(periodSeconds),
      }),
    },
  ];
  return (
    <div className={styles['authenticator-setup']} data-ui="authenticator-setup">
      <div className={styles['scan']}>
        <ol className={styles['steps']} aria-label={t('ui.authenticatorSetup.steps')}>
          <li>
            <Text size="sm">{t('ui.authenticatorSetup.install')}</Text>
          </li>
          <li>
            <Text size="sm">{t('ui.authenticatorSetup.scan')}</Text>
          </li>
        </ol>
        <QrCode value={uri} label={t('ui.authenticatorSetup.qr', { issuer, account: accountName })} />
      </div>
      <Disclosure
        showLabel={t('ui.authenticatorSetup.showKey')}
        hideLabel={t('ui.authenticatorSetup.hideKey')}
        defaultOpen={showKey}
      >
        <Stack gap="4">
          <SecretKeyField
            label={t('ui.authenticatorSetup.key')}
            value={secret}
            description={t('ui.authenticatorSetup.keyHint')}
          />
          <DescriptionList items={settings} layout="columns" label={t('ui.authenticatorSetup.settings')} />
        </Stack>
      </Disclosure>
    </div>
  );
}
