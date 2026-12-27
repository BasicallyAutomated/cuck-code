/**
 * Layout preview (components inside compact / medium / expanded frames — each frame carries `data-layout`,
 * so layout-aware module rules apply inside it), the shell's floating-panel look built from Box, and a
 * settings section built from the library.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import {
  Box,
  Button,
  Card,
  FilterBar,
  Grid,
  Inline,
  PageFrame,
  SegmentedControl,
  SettingRow,
  SettingsSection,
  SidePanel,
  SidePanelHeader,
  Stack,
  Switch,
  Text,
  TextField,
} from '@cuckcode/ui';
import type { CopyText } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

type LayoutName = 'compact' | 'medium' | 'expanded';

const FRAMES: readonly {
  readonly layout: LayoutName;
  readonly className: string | undefined;
  readonly name: CopyText;
}[] = [
  { layout: 'compact', className: styles['frame-compact'], name: t('gallery.layout.compact') },
  { layout: 'medium', className: styles['frame-medium'], name: t('gallery.layout.medium') },
  { layout: 'expanded', className: styles['frame-expanded'], name: t('gallery.layout.expanded') },
];

function FrameContent() {
  const [value, setValue] = useState('');
  return (
    <Card>
      <Text as="p" weight="semibold" truncate>
        {t('gallery.overlays.dialogTitle')}
      </Text>
      <TextField label={t('gallery.overlays.dialogField')} value={value} onChange={setValue} />
      <Inline gap="2" wrap justify="end">
        <Button variant="ghost">{t('gallery.overlays.dialogCancel')}</Button>
        <Button variant="primary">{t('gallery.overlays.dialogConfirm')}</Button>
      </Inline>
    </Card>
  );
}

/** The FilterBar specimen: a live search, a category Select, a segmented choice, an action and the count line. */
function FilterBarSpecimen() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [show, setShow] = useState('all');
  return (
    <FilterBar
      label={t('gallery.layout.filterBar.label')}
      filters={[
        {
          kind: 'search',
          id: 'q',
          label: t('gallery.layout.filterBar.search'),
          placeholder: t('gallery.layout.filterBar.placeholder'),
          value: query,
          onChange: setQuery,
        },
        {
          kind: 'select',
          id: 'category',
          label: t('gallery.layout.filterBar.category'),
          value: category,
          onChange: setCategory,
          options: [
            { value: 'all', label: t('gallery.layout.filterBar.categories.all') },
            { value: 'files', label: t('gallery.layout.filterBar.categories.files') },
            { value: 'sales', label: t('gallery.layout.filterBar.categories.sales') },
          ],
        },
        {
          kind: 'segmented',
          id: 'show',
          label: t('gallery.layout.filterBar.show'),
          value: show,
          onChange: setShow,
          options: [
            { value: 'all', label: t('gallery.layout.filterBar.shows.all') },
            { value: 'installed', label: t('gallery.layout.filterBar.shows.installed') },
          ],
        },
      ]}
      actions={<Button variant="secondary">{t('gallery.layout.filterBar.action')}</Button>}
      summary={t('gallery.layout.filterBar.summary')}
    />
  );
}

export function LayoutSection() {
  return (
    <GallerySection name="layout" title={t('gallery.sections.layout')}>
      <Stack gap="4">
        {FRAMES.map((frame) => (
          <div
            key={frame.layout}
            className={frame.className}
            data-layout={frame.layout}
            role="group"
            aria-label={t('gallery.layout.frameLabel', { layout: frame.name })}
          >
            <Stack gap="2">
              <Text size="xs" weight="medium" tone="muted">
                {frame.name}
              </Text>
              <FrameContent />
            </Stack>
          </div>
        ))}
        <Specimen caption={t('gallery.layout.panels')}>
          <Box surface="sunken" radius="container" padding="3">
            <Grid gap="3" minColumn="sm">
              <Box surface="surface" radius="panel" elevation="md" padding="6">
                <Text weight="semibold">{t('gallery.layout.panelSidebar')}</Text>
              </Box>
              <Box surface="bg" radius="panel" elevation="md" padding="6">
                <Text weight="semibold">{t('gallery.layout.panelMain')}</Text>
              </Box>
            </Grid>
          </Box>
        </Specimen>
        <Specimen caption={t('gallery.layout.sidePanel.caption')}>
          <Box padding="0">
            <SidePanel
              label={t('gallery.layout.sidePanel.label')}
              header={<SidePanelHeader title={t('gallery.layout.sidePanel.label')} onClose={() => undefined} />}
            >
              <Text as="p">{t('gallery.layout.sidePanel.body')}</Text>
            </SidePanel>
          </Box>
        </Specimen>
        <Specimen caption={t('gallery.layout.sidePanelHeader.caption')}>
          <SidePanelHeader
            title={t('gallery.layout.sidePanelHeader.label')}
            actions={
              <Button variant="ghost" size="sm">
                {t('gallery.layout.sidePanelHeader.action')}
              </Button>
            }
            onClose={() => undefined}
          />
        </Specimen>
        <Specimen caption={t('gallery.layout.filterBar.caption')}>
          <FilterBarSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.layout.pageFrame.caption')}>
          <PageFrame
            src="data:text/html,%3Cp%20style%3D%22font%3A16px%20system-ui%22%3E390%C3%97844%3C%2Fp%3E"
            title={t('gallery.layout.pageFrame.label')}
            size={{ width: 390, height: 844 }}
          />
        </Specimen>
        {/* @gen:specimens:layout */}
      </Stack>
    </GallerySection>
  );
}

type Density = 'comfortable' | 'compact';

export function SettingsGallerySection() {
  const [reduce, setReduce] = useState(false);
  const [density, setDensity] = useState<Density>('comfortable');
  return (
    <GallerySection name="settings" title={t('gallery.sections.settings')}>
      <SettingsSection
        id="gallery-settings"
        title={t('gallery.settings.sectionTitle')}
        description={t('gallery.settings.sectionDescription')}
      >
        <SettingRow description={t('gallery.settings.rowHelp')}>
          <Switch label={t('gallery.forms.switchLabel')} checked={reduce} onChange={setReduce} />
        </SettingRow>
        <SettingRow>
          <SegmentedControl<Density>
            label={t('gallery.forms.densityLabel')}
            value={density}
            onChange={setDensity}
            options={[
              { value: 'comfortable', label: t('gallery.forms.densityComfortable') },
              { value: 'compact', label: t('gallery.forms.densityCompact') },
            ]}
          />
        </SettingRow>
      </SettingsSection>
      {/* @gen:specimens:settings */}
    </GallerySection>
  );
}
