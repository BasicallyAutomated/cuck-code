/**
 * The "Billing" gallery section, made by pnpm new:component --section billing: prices, plans, usage, limits,
 * invoices and the payment method, with sample data (gallery copy, so the pseudo-locale marks it).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  FeatureList,
  InvoiceList,
  LimitNotice,
  PaymentMethodCard,
  PlanCard,
  PriceTag,
  PricingTable,
  Stack,
  SubscriptionSummary,
  UsageBar,
  UsageMeter,
  UsageMeterList,
  type InvoiceItem,
  type PricingPlan,
} from '@cuckcode/ui';

const noop = (): void => undefined;
const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });
const GB = 1_000_000_000;

const plans = (): readonly PricingPlan[] => [
  {
    id: 'free',
    name: t('gallery.billing.plans.free.name'),
    description: t('gallery.billing.plans.free.description'),
    price: null,
    highlights: [t('gallery.billing.plans.highlights.trial')],
  },
  {
    id: 'plus',
    name: t('gallery.billing.plans.plus.name'),
    description: t('gallery.billing.plans.plus.description'),
    price: { month: usd(2000), year: usd(19200) },
    highlights: [
      t('gallery.billing.plans.highlights.messages'),
      t('gallery.billing.plans.highlights.models'),
      t('gallery.billing.plans.highlights.storage'),
    ],
    recommended: true,
  },
  {
    id: 'team',
    name: t('gallery.billing.plans.team.name'),
    description: t('gallery.billing.plans.team.description'),
    price: { month: usd(3000), year: usd(28800) },
    highlights: [
      t('gallery.billing.plans.highlights.unlimited'),
      t('gallery.billing.plans.highlights.shared'),
      t('gallery.billing.plans.highlights.support'),
    ],
  },
];

const INVOICES: readonly InvoiceItem[] = [
  { id: 'i1', number: 'A1B2-0001', issuedAt: '2026-07-10T09:00:00Z', total: usd(2000), status: 'paid' },
  { id: 'i2', number: 'A1B2-0002', issuedAt: '2026-08-10T09:00:00Z', total: usd(2000), status: 'paid' },
  { id: 'i3', number: 'A1B2-0003', issuedAt: '2026-09-10T09:00:00Z', total: usd(2000), status: 'uncollectible' },
  { id: 'i4', number: 'A1B2-0004', issuedAt: '2026-10-10T09:00:00Z', total: usd(2000), status: 'open' },
];

function PricingTableSpecimen() {
  const [interval, setInterval] = useState<'month' | 'year'>('month');
  return (
    <PricingTable
      label={t('gallery.billing.pricingTable.label')}
      plans={plans()}
      interval={interval}
      onIntervalChange={setInterval}
      currentPlanId="free"
      actionsFor={(plan) =>
        plan.id === 'free'
          ? [{ id: 'current', label: t('gallery.billing.pricingTable.current'), onSelect: noop, disabled: true }]
          : [
              {
                id: 'choose',
                label: t('gallery.billing.pricingTable.choose'),
                onSelect: noop,
                variant: plan.recommended === true ? 'primary' : 'secondary',
              },
            ]
      }
    />
  );
}

export function BillingSection() {
  const [plus] = plans().filter((plan) => plan.id === 'plus');
  return (
    <GallerySection name="billing" title={t('gallery.billing.title')}>
      <Specimen caption={t('gallery.billing.priceTag.caption')}>
        <Stack gap="4">
          <PriceTag value={usd(2000)} per="month" />
          <PriceTag value={usd(19200)} per="year" note={t('gallery.billing.priceTag.note')} size="md" />
          <PriceTag value={null} size="md" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.billing.featureList.caption')}>
        <FeatureList
          label={t('gallery.billing.featureList.label')}
          items={[
            t('gallery.billing.plans.highlights.messages'),
            t('gallery.billing.plans.highlights.models'),
            { text: t('gallery.billing.plans.highlights.shared'), included: false },
          ]}
        />
      </Specimen>
      {plus === undefined ? null : (
        <Specimen caption={t('gallery.billing.planCard.caption')}>
          <PlanCard
            plan={plus}
            interval="month"
            actions={[
              { id: 'upgrade', label: t('gallery.billing.planCard.choose'), onSelect: noop, variant: 'primary' },
            ]}
          />
        </Specimen>
      )}
      <Specimen caption={t('gallery.billing.pricingTable.caption')}>
        <PricingTableSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.billing.usageBar.caption')}>
        <Stack gap="3">
          <UsageBar label={t('gallery.billing.usageBar.label')} used={312} limit={1000} />
          <UsageBar label={t('gallery.billing.usageBar.label')} used={860} limit={1000} />
          <UsageBar label={t('gallery.billing.usageBar.label')} used={1000} limit={1000} />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.billing.usageMeter.caption')}>
        <UsageMeter
          label={t('gallery.billing.usageMeter.messages')}
          used={860}
          limit={1000}
          caption={t('gallery.billing.usageMeter.resets')}
        />
      </Specimen>
      <Specimen caption={t('gallery.billing.usageMeterList.caption')}>
        <UsageMeterList
          label={t('gallery.billing.usageMeterList.label')}
          meters={[
            {
              id: 'messages',
              label: t('gallery.billing.usageMeter.messages'),
              used: 312,
              limit: 1000,
              caption: t('gallery.billing.usageMeter.resets'),
            },
            {
              id: 'storage',
              label: t('gallery.billing.usageMeter.storage'),
              used: 9.6 * GB,
              limit: 10 * GB,
              format: 'bytes',
            },
            { id: 'seats', label: t('gallery.billing.usageMeter.seats'), used: 6, limit: null },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.billing.invoiceList.caption')}>
        <InvoiceList label={t('gallery.billing.invoiceList.label')} invoices={INVOICES} onOpen={noop} />
      </Specimen>
      <Specimen caption={t('gallery.billing.paymentMethodCard.caption')}>
        <PaymentMethodCard
          method={{ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 }}
          actions={[{ id: 'update', label: t('gallery.billing.paymentMethodCard.update'), onSelect: noop }]}
        />
      </Specimen>
      <Specimen caption={t('gallery.billing.subscriptionSummary.caption')}>
        <SubscriptionSummary
          planName={t('gallery.billing.plans.plus.name')}
          status="active"
          price={usd(2000)}
          interval="month"
          caption={t('gallery.billing.subscriptionSummary.renews')}
          actions={[
            {
              id: 'change',
              label: t('gallery.billing.subscriptionSummary.change'),
              onSelect: noop,
              variant: 'primary',
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.billing.limitNotice.caption')}>
        <Stack gap="3">
          <LimitNotice
            level="warning"
            title={t('gallery.billing.limitNotice.warningTitle')}
            description={t('gallery.billing.limitNotice.warningDescription')}
            usage={{ label: t('gallery.billing.limitNotice.usage'), used: 850, limit: 1000 }}
          />
          <LimitNotice
            level="reached"
            title={t('gallery.billing.limitNotice.reachedTitle')}
            description={t('gallery.billing.limitNotice.reachedDescription')}
            action={{ id: 'upgrade', label: t('gallery.billing.limitNotice.upgrade'), onSelect: noop }}
          />
        </Stack>
      </Specimen>
      {/* @gen:specimens:billing */}
    </GallerySection>
  );
}
