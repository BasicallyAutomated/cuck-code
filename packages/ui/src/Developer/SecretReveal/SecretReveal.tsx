/**
 * SecretReveal — secrets shown once (the props' JSDoc in ../../types.ts says when to use it): a warning Callout, each
 * secret as a CopyField (the library's copy behaviour), then the caller's details.
 */
import { t } from '../../adapters/strings.ts';
import type { SecretRevealProps } from '../../types.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { CopyField } from '../../CopyField/CopyField.tsx';
import styles from './SecretReveal.module.css';

export function SecretReveal({ secrets, warning, children }: SecretRevealProps) {
  return (
    <div className={styles['secret-reveal']} data-ui="secret-reveal">
      <Callout tone="warning" icon="warning" title={t('ui.secretReveal.title')}>
        {warning ?? t('ui.secretReveal.warning')}
      </Callout>
      {secrets.map((secret) => (
        <CopyField
          key={secret.id}
          label={secret.label}
          value={secret.value}
          copiedMessage={t('ui.secretReveal.copied', { label: secret.label })}
          {...(secret.description === undefined ? {} : { description: secret.description })}
        />
      ))}
      {children}
    </div>
  );
}
