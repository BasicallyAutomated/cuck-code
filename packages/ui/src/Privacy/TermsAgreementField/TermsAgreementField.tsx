/**
 * TermsAgreementField — the agreement on a sign-up form (props and when to use it: ../../types.ts): an unticked
 * Checkbox carrying the label and the error, then the documents as LegalLinks under it (outside the label, so
 * following a link never ticks the box).
 */
import { t } from '../../adapters/strings.ts';
import type { TermsAgreementFieldProps } from '../../types.ts';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { LegalLinks } from '../LegalLinks/LegalLinks.tsx';

export function TermsAgreementField({ label, checked, onChange, links, error, id }: TermsAgreementFieldProps) {
  return (
    <div data-ui="terms-agreement-field">
      <Stack gap="1">
        <Checkbox
          label={label}
          checked={checked}
          onChange={onChange}
          required
          {...(id === undefined ? {} : { id })}
          {...(error === undefined ? {} : { error })}
        />
        <LegalLinks label={t('ui.termsAgreement.links')} links={links} />
      </Stack>
    </div>
  );
}
