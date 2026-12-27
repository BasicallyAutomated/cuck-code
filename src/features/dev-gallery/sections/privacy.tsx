/**
 * The "Privacy" gallery section, made by pnpm new:component --section privacy: consent (category rows, the
 * preferences, the banner), "download my data" (export rows and list), account deletion (checklist, blockers, the
 * confirmation), retention rows, and the legal pieces (document, updated-terms screen, links, the sign-up agreement),
 * with sample data (gallery copy, so the pseudo-locale marks it). Specimens go above the anchor; pnpm
 * component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AcceptTermsScreen,
  ConsentBanner,
  ConsentCategoryRow,
  ConsentPreferences,
  DeletionBlockerList,
  DeletionChecklist,
  DeletionConfirmForm,
  ExportRequestList,
  ExportRequestRow,
  LegalDocument,
  LegalLinks,
  RetentionPolicyRow,
  RowList,
  Stack,
  TermsAgreementField,
  Text,
  type ConsentCategory,
  type DataExportItem,
  type LegalLinkSpec,
} from '@cuckcode/ui';

const noop = (): void => undefined;

const categories = (): readonly ConsentCategory[] => [
  {
    id: 'necessary',
    title: t('gallery.privacy.category.necessary.title'),
    description: t('gallery.privacy.category.necessary.description'),
    required: true,
  },
  {
    id: 'preferences',
    title: t('gallery.privacy.category.preferences.title'),
    description: t('gallery.privacy.category.preferences.description'),
  },
  {
    id: 'analytics',
    title: t('gallery.privacy.category.analytics.title'),
    description: t('gallery.privacy.category.analytics.description'),
  },
  {
    id: 'marketing',
    title: t('gallery.privacy.category.marketing.title'),
    description: t('gallery.privacy.category.marketing.description'),
    lockedReason: t('gallery.privacy.category.gpc'),
  },
];

const EXPORTS: readonly DataExportItem[] = [
  { id: 'e4', status: 'preparing', requestedAt: '2026-10-17T09:00:00Z', expiresAt: null, sizeBytes: null },
  {
    id: 'e3',
    status: 'ready',
    requestedAt: '2026-10-15T09:00:00Z',
    expiresAt: '2026-10-22T10:00:00Z',
    sizeBytes: 48_200_000,
  },
  { id: 'e2', status: 'failed', requestedAt: '2026-09-20T09:00:00Z', expiresAt: null, sizeBytes: null },
  {
    id: 'e1',
    status: 'expired',
    requestedAt: '2026-08-30T09:00:00Z',
    expiresAt: '2026-09-06T10:00:00Z',
    sizeBytes: 31_700_000,
  },
];

const links = (): readonly LegalLinkSpec[] => [
  { id: 'terms', label: t('gallery.privacy.legalLinks.terms'), onSelect: noop },
  { id: 'privacy', label: t('gallery.privacy.legalLinks.privacy'), onSelect: noop },
  { id: 'choices', label: t('gallery.privacy.legalLinks.choices'), onSelect: noop },
];

function CategoryRowSpecimen() {
  const [granted, setGranted] = useState(false);
  const [required, optional, , locked] = categories();
  if (required === undefined || optional === undefined || locked === undefined) return null;
  return (
    <Stack gap="0">
      <ConsentCategoryRow category={optional} granted={granted} onChange={setGranted} />
      <ConsentCategoryRow category={required} granted onChange={noop} />
      <ConsentCategoryRow category={locked} granted={false} onChange={noop} />
    </Stack>
  );
}

function PreferencesSpecimen() {
  const [choices, setChoices] = useState<Readonly<Record<string, boolean>>>({ preferences: true });
  return (
    <ConsentPreferences
      label={t('gallery.privacy.consentPreferences.label')}
      categories={categories()}
      choices={choices}
      onChoicesChange={setChoices}
      status={t('gallery.privacy.consentPreferences.status')}
      onSave={noop}
      onAcceptAll={noop}
      onRejectAll={noop}
    />
  );
}

function ConfirmFormSpecimen({ error }: { readonly error?: boolean }) {
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  return (
    <DeletionConfirmForm
      label={t('gallery.privacy.deletionConfirmForm.label')}
      phrase={t('gallery.privacy.deletionConfirmForm.phrase')}
      typed={typed}
      onTypedChange={setTyped}
      password={password}
      onPasswordChange={setPassword}
      submitLabel={t('gallery.privacy.deletionConfirmForm.submit')}
      onSubmit={noop}
      {...(error === true ? { error: t('gallery.privacy.deletionConfirmForm.error') } : {})}
    />
  );
}

function RetentionSpecimen() {
  const [value, setValue] = useState('forever');
  const options = [
    { value: 'forever', label: t('gallery.privacy.retentionPolicyRow.forever') },
    { value: '30', label: t('gallery.privacy.retentionPolicyRow.days30') },
    { value: '365', label: t('gallery.privacy.retentionPolicyRow.days365') },
  ];
  return (
    <Stack gap="0">
      <RetentionPolicyRow
        title={t('gallery.privacy.retentionPolicyRow.chat')}
        description={t('gallery.privacy.retentionPolicyRow.chatDescription')}
        value={value}
        options={options}
        onChange={setValue}
      />
      <RetentionPolicyRow
        title={t('gallery.privacy.retentionPolicyRow.recordings')}
        value="365"
        options={options}
        onChange={noop}
        lockedBy={t('gallery.privacy.retentionPolicyRow.setBy')}
      />
    </Stack>
  );
}

function AgreementSpecimen() {
  const [checked, setChecked] = useState(false);
  return (
    <Stack gap="5">
      <TermsAgreementField
        id="gallery-terms"
        label={t('gallery.privacy.termsAgreementField.label')}
        checked={checked}
        onChange={setChecked}
        links={links().slice(0, 2)}
      />
      <TermsAgreementField
        id="gallery-terms-error"
        label={t('gallery.privacy.termsAgreementField.label')}
        checked={false}
        onChange={noop}
        links={links().slice(0, 2)}
        error={t('gallery.privacy.termsAgreementField.error')}
      />
    </Stack>
  );
}

export function PrivacySection() {
  return (
    <GallerySection name="privacy" title={t('gallery.privacy.title')}>
      <Specimen caption={t('gallery.privacy.consentCategoryRow.caption')}>
        <CategoryRowSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.privacy.consentPreferences.caption')}>
        <PreferencesSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.privacy.consentBanner.caption')}>
        <ConsentBanner
          presentation="inline"
          title={t('gallery.privacy.consentBanner.title')}
          description={t('gallery.privacy.consentBanner.description')}
          notice={t('gallery.privacy.consentBanner.notice')}
          links={<LegalLinks label={t('gallery.privacy.legalLinks.label')} links={links().slice(1, 2)} />}
          onAcceptAll={noop}
          onRejectAll={noop}
          onCustomise={noop}
        />
      </Specimen>
      <Specimen caption={t('gallery.privacy.exportRequestRow.caption')}>
        <RowList label={t('gallery.privacy.exportRequestList.label')}>
          {EXPORTS.map((item) => (
            <ExportRequestRow key={item.id} item={item} onDownload={noop} />
          ))}
        </RowList>
      </Specimen>
      <Specimen caption={t('gallery.privacy.exportRequestList.caption')}>
        <Stack gap="4">
          <ExportRequestList
            label={t('gallery.privacy.exportRequestList.label')}
            items={EXPORTS.slice(1, 2)}
            onDownload={noop}
            empty={t('gallery.privacy.exportRequestList.empty')}
          />
          <ExportRequestList
            label={t('gallery.privacy.exportRequestList.label')}
            items={[]}
            onDownload={noop}
            empty={t('gallery.privacy.exportRequestList.empty')}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.privacy.deletionChecklist.caption')}>
        <DeletionChecklist
          headingLevel={3}
          deleted={[
            { id: 'profile', label: t('gallery.privacy.deletionChecklist.profile') },
            { id: 'conversations', label: t('gallery.privacy.deletionChecklist.conversations') },
            { id: 'files', label: t('gallery.privacy.deletionChecklist.files') },
          ]}
          retained={[
            {
              id: 'invoices',
              label: t('gallery.privacy.deletionChecklist.invoices'),
              detail: t('gallery.privacy.deletionChecklist.invoicesDetail'),
            },
            {
              id: 'audit',
              label: t('gallery.privacy.deletionChecklist.audit'),
              detail: t('gallery.privacy.deletionChecklist.auditDetail'),
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.privacy.deletionBlockerList.caption')}>
        <DeletionBlockerList
          title={t('gallery.privacy.deletionBlockerList.title')}
          items={[
            {
              id: 'acme',
              label: t('gallery.privacy.deletionBlockerList.org'),
              action: { id: 'open', label: t('gallery.privacy.deletionBlockerList.open'), onSelect: noop },
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.privacy.deletionConfirmForm.caption')}>
        <Stack gap="6">
          <ConfirmFormSpecimen />
          <ConfirmFormSpecimen error />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.privacy.retentionPolicyRow.caption')}>
        <RetentionSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.privacy.legalDocument.caption')}>
        <LegalDocument
          headingLevel={2}
          title={t('gallery.privacy.legalDocument.title')}
          version="1.0"
          effective="2026-10-01"
          notice={
            <Text as="p" size="sm" tone="warning">
              {t('gallery.privacy.legalDocument.notice')}
            </Text>
          }
        >
          <Text as="p">{t('gallery.privacy.legalDocument.body')}</Text>
        </LegalDocument>
      </Specimen>
      <Specimen caption={t('gallery.privacy.acceptTermsScreen.caption')}>
        <AcceptTermsScreen
          presentation="inline"
          title={t('gallery.privacy.acceptTermsScreen.title')}
          description={t('gallery.privacy.acceptTermsScreen.description')}
          documents={[
            {
              id: 'terms',
              title: t('gallery.privacy.acceptTermsScreen.terms'),
              version: '2.0',
              effective: '2026-11-01',
              onRead: noop,
            },
            {
              id: 'privacy',
              title: t('gallery.privacy.acceptTermsScreen.privacy'),
              version: '1.1',
              effective: '2026-11-01',
              onRead: noop,
            },
          ]}
          onAccept={noop}
          secondaryAction={{ label: t('gallery.privacy.acceptTermsScreen.signOut'), onClick: noop }}
        />
      </Specimen>
      <Specimen caption={t('gallery.privacy.legalLinks.caption')}>
        <Stack gap="4">
          <LegalLinks label={t('gallery.privacy.legalLinks.label')} links={links()} />
          <LegalLinks label={t('gallery.privacy.legalLinks.label')} links={links()} align="center" />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.privacy.termsAgreementField.caption')}>
        <AgreementSpecimen />
      </Specimen>
      {/* @gen:specimens:privacy */}
    </GallerySection>
  );
}
