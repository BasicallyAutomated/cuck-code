/**
 * The "Platform" gallery section, made by pnpm new:component --section platform: the language picker, the flag
 * override panel and the tour parts, each live (local state only).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  Box,
  Button,
  FlagOverrideRow,
  FlagOverridesPanel,
  Inline,
  LocalePicker,
  Tour,
  TourAnchor,
  TourStepCard,
  type FlagState,
} from '@cuckcode/ui';

const noop = (): void => undefined;

/** The tour's anchors (ids, not text). */
const ANCHORS = { start: 'gallery.start', other: 'gallery.other' } as const;

/** Sample flags (the real ones are developer data from config/flags.ts). */
const sampleFlags = (): readonly FlagState[] => [
  {
    name: 'billing.annualPlans',
    description: t('gallery.platform.flags.annual'),
    defaultValue: true,
    remoteValue: true,
    override: null,
    value: true,
  },
  {
    name: 'tours.shell',
    description: t('gallery.platform.flags.tour'),
    defaultValue: true,
    remoteValue: null,
    override: false,
    value: false,
  },
];

function LocalePickerSpecimen() {
  const [value, setValue] = useState<'system' | 'en' | 'de'>('system');
  return (
    <LocalePicker
      label={t('gallery.platform.localePicker.label')}
      description={t('gallery.platform.localePicker.description')}
      value={value}
      onChange={setValue}
      options={[
        { value: 'system', label: t('gallery.platform.localePicker.system') },
        { value: 'en', label: t('gallery.platform.localePicker.english') },
        { value: 'de', label: t('gallery.platform.localePicker.german') },
      ]}
    />
  );
}

function FlagsSpecimen() {
  const [flags, setFlags] = useState(sampleFlags);
  const override = (name: string, value: boolean | null): void => {
    setFlags((current) =>
      current.map((flag) =>
        flag.name === name ? { ...flag, override: value, value: value ?? flag.remoteValue ?? flag.defaultValue } : flag,
      ),
    );
  };
  return (
    <FlagOverridesPanel
      label={t('gallery.platform.flags.label')}
      flags={flags}
      onOverride={override}
      onReset={() => {
        setFlags(
          sampleFlags().map((flag) => ({ ...flag, override: null, value: flag.remoteValue ?? flag.defaultValue })),
        );
      }}
    />
  );
}

function TourSpecimen() {
  const [open, setOpen] = useState(false);
  return (
    <Inline gap="3" wrap align="center">
      <TourAnchor id={ANCHORS.start}>
        <Button
          variant="primary"
          onClick={() => {
            setOpen(true);
          }}
        >
          {t('gallery.platform.tour.start')}
        </Button>
      </TourAnchor>
      <TourAnchor id={ANCHORS.other}>
        <Button onClick={noop}>{t('gallery.platform.tour.other')}</Button>
      </TourAnchor>
      <Tour
        label={t('gallery.platform.tour.label')}
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        steps={[
          {
            id: 'first',
            anchor: ANCHORS.start,
            title: t('gallery.platform.tour.first.title'),
            body: t('gallery.platform.tour.first.body'),
          },
          {
            id: 'second',
            anchor: ANCHORS.other,
            title: t('gallery.platform.tour.second.title'),
            body: t('gallery.platform.tour.second.body'),
          },
        ]}
      />
    </Inline>
  );
}

export function PlatformSection() {
  const [first] = sampleFlags();
  return (
    <GallerySection name="platform" title={t('gallery.platform.title')}>
      <Specimen caption={t('gallery.platform.localePicker.caption')}>
        <LocalePickerSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.platform.flags.caption')}>
        {first === undefined ? null : <FlagOverrideRow flag={first} onOverride={noop} />}
        <FlagsSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.platform.tourStepCard.caption')}>
        <Box surface="raised" radius="overlay" padding="4" elevation="md">
          <TourStepCard
            title={t('gallery.platform.tourStepCard.title')}
            body={t('gallery.platform.tourStepCard.body')}
            index={1}
            count={3}
            onNext={noop}
            onBack={noop}
            onSkip={noop}
          />
        </Box>
      </Specimen>
      <Specimen caption={t('gallery.platform.tour.caption')}>
        <TourSpecimen />
      </Specimen>
      {/* @gen:specimens:platform */}
    </GallerySection>
  );
}
