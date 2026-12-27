/**
 * PaymentMethodCard — a Card with a CardHeader ("Payment method"), "Visa ending in 4242" and its expiry (or "No
 * payment method on file"), and an ActionBar. No card number is ever shown or asked for.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { PaymentMethodCardProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Card } from '../../Card/Card.tsx';
import { CardHeader } from '../../CardHeader/CardHeader.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';
import { cardBrandName } from '../format.ts';

export function PaymentMethodCard({ method, actions = [], headingLevel = 3 }: PaymentMethodCardProps) {
  const headingId = useId();
  return (
    <div data-ui="payment-method-card">
      <Card as="section" aria-labelledby={headingId} padding="4">
        <CardHeader titleId={headingId} headingLevel={headingLevel} title={t('ui.paymentMethod.title')} />
        {method === null ? (
          <Text tone="muted">{t('ui.paymentMethod.none')}</Text>
        ) : (
          <Stack gap="0.5">
            <Text weight="medium">
              {t('ui.paymentMethod.card', { brand: cardBrandName(method.brand), last4: method.last4 })}
            </Text>
            {method.expMonth === null || method.expYear === null ? null : (
              <Text size="sm" tone="muted">
                {t('ui.paymentMethod.expires', {
                  month: String(method.expMonth).padStart(2, '0'),
                  year: String(method.expYear),
                })}
              </Text>
            )}
          </Stack>
        )}
        <ActionBar actions={actions} align="start" size="md" />
      </Card>
    </div>
  );
}
