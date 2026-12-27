/** Forms: text field, text area, select, checkbox, switch, segmented control and tabs in each state. */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { Checkbox, Grid, SegmentedControl, Select, Stack, Switch, Tabs, Text, TextArea, TextField } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

type Language = 'en' | 'de' | 'ja';
type Density = 'comfortable' | 'compact' | 'spacious';
type Tab = 'profile' | 'privacy' | 'billing';

export function FormsSection() {
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [language, setLanguage] = useState<Language>('en');
  const [stats, setStats] = useState(true);
  const [terms, setTerms] = useState(false);
  const [compact, setCompact] = useState(false);
  const [density, setDensity] = useState<Density>('comfortable');
  const [tab, setTab] = useState<Tab>('profile');

  return (
    <GallerySection name="forms" title={t('gallery.sections.forms')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.captions.withDescription')}>
          <TextField
            label={t('gallery.forms.nameLabel')}
            description={t('gallery.forms.nameHelp')}
            placeholder={t('gallery.forms.namePlaceholder')}
            value={name}
            onChange={setName}
            required
          />
        </Specimen>
        <Specimen caption={t('gallery.captions.error')}>
          <TextField
            label={t('gallery.forms.nameLabel')}
            error={t('gallery.forms.nameError')}
            value=""
            onChange={setName}
            required
          />
        </Specimen>
        <Specimen caption={t('gallery.captions.variants')}>
          <TextField type="search" label={t('gallery.forms.searchLabel')} value={search} onChange={setSearch} />
        </Specimen>
        <Specimen caption={t('gallery.captions.disabled')}>
          <TextField
            label={t('gallery.forms.disabledLabel')}
            value={t('gallery.states.item', { n: 7 })}
            onChange={setSearch}
            disabled
          />
        </Specimen>
        <Specimen caption={t('gallery.captions.variants')}>
          <TextArea
            label={t('gallery.forms.messageLabel')}
            placeholder={t('gallery.forms.messagePlaceholder')}
            value={message}
            onChange={setMessage}
            rows={2}
            maxHeight="composer"
          />
        </Specimen>
        <Specimen caption={t('gallery.captions.variants')}>
          <Select<Language>
            label={t('gallery.forms.languageLabel')}
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'en', label: t('gallery.forms.languageEnglish') },
              { value: 'de', label: t('gallery.forms.languageGerman') },
              { value: 'ja', label: t('gallery.forms.languageJapanese') },
            ]}
          />
        </Specimen>
        <Specimen caption={t('gallery.captions.states')}>
          <Stack gap="3">
            <Checkbox
              label={t('gallery.forms.checkboxLabel')}
              description={t('gallery.forms.checkboxHelp')}
              checked={stats}
              onChange={setStats}
            />
            <Checkbox
              label={t('gallery.forms.termsLabel')}
              error={t('gallery.forms.checkboxError')}
              checked={terms}
              onChange={setTerms}
              required
            />
            <Checkbox label={t('gallery.forms.switchDisabled')} checked onChange={setTerms} disabled />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.captions.states')}>
          <Stack gap="3">
            <Switch
              label={t('gallery.forms.switchLabel')}
              description={t('gallery.forms.switchHelp')}
              checked={compact}
              onChange={setCompact}
            />
            <Switch label={t('gallery.forms.switchDisabled')} checked={false} onChange={setCompact} disabled />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.forms.densityLabel')}>
          <SegmentedControl<Density>
            label={t('gallery.forms.densityLabel')}
            value={density}
            onChange={setDensity}
            options={[
              { value: 'comfortable', label: t('gallery.forms.densityComfortable') },
              { value: 'compact', label: t('gallery.forms.densityCompact') },
              { value: 'spacious', label: t('gallery.forms.densitySpacious') },
            ]}
          />
        </Specimen>
      </Grid>
      <Specimen caption={t('gallery.forms.tabsLabel')}>
        <Tabs<Tab>
          label={t('gallery.forms.tabsLabel')}
          value={tab}
          onChange={setTab}
          tabs={[
            {
              value: 'profile',
              label: t('gallery.forms.tabProfile'),
              panel: <Text as="p">{t('gallery.forms.panelProfile')}</Text>,
            },
            {
              value: 'privacy',
              label: t('gallery.forms.tabPrivacy'),
              panel: <Text as="p">{t('gallery.forms.panelPrivacy')}</Text>,
            },
            {
              value: 'billing',
              label: t('gallery.forms.tabBilling'),
              panel: <Text as="p">{t('gallery.forms.panelBilling')}</Text>,
            },
          ]}
        />
      </Specimen>
      {/* @gen:specimens:forms */}
    </GallerySection>
  );
}
