/**
 * The "Image studio" gallery section, made by pnpm new:component --section image-studio: image generation's results
 * (ImageOption, ImageVariations, ImageGenerationCard), on the gallery's painted sample pictures (brand tokens, no
 * third-party images). ImagePlaceholder, ActionBar, the prompt, the mask editor and the media tiles are in the "Image
 * editing" section.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleImages } from '../sample-images.ts';
import {
  ImageGenerationCard,
  ImageOption,
  ImageVariations,
  Inline,
  Stack,
  type ActionSpec,
  type ImageVariation,
} from '@cuckcode/ui';

const noop = (): void => undefined;
/** The sample pictures' size (sample-images.ts paints 320 × 240). */
const SAMPLE = { width: 320, height: 240 } as const;
const PROMPT = t('gallery.imageStudio.prompt');

function variations(images: readonly string[]): ImageVariation[] {
  return images.map((src, index) => ({
    id: `v${String(index)}`,
    src,
    alt: PROMPT,
    ...SAMPLE,
    ...(index === 1 ? { badge: t('gallery.imageStudio.imageOption.upscaled') } : {}),
  }));
}

const ACTIONS: readonly ActionSpec[] = [
  { id: 'upscale', label: t('gallery.imageStudio.imageGenerationCard.upscale'), icon: 'upscale', onSelect: noop },
  { id: 'edit', label: t('gallery.imageStudio.imageGenerationCard.edit'), icon: 'brush', onSelect: noop },
  {
    id: 'regenerate',
    label: t('gallery.imageStudio.imageGenerationCard.regenerate'),
    icon: 'regenerate',
    onSelect: noop,
  },
];

function VariationsDemo() {
  const images = useSampleImages(4);
  const [chosen, setChosen] = useState<string | null>('v1');
  return (
    <Stack gap="4">
      <ImageVariations
        label={t('gallery.imageStudio.imageVariations.label')}
        images={variations(images)}
        selectedId={chosen}
        onSelect={setChosen}
      />
      <ImageVariations
        label={t('gallery.imageStudio.imageVariations.label')}
        images={[]}
        onSelect={noop}
        pending={2}
        pendingAspect={SAMPLE.width / SAMPLE.height}
      />
    </Stack>
  );
}

function CardDemo() {
  const images = useSampleImages(4);
  const [chosen, setChosen] = useState<string | null>('v0');
  return (
    <Stack gap="4">
      <ImageGenerationCard
        prompt={PROMPT}
        kind={t('gallery.imageStudio.imageGenerationCard.kind')}
        meta={t('gallery.imageStudio.imageGenerationCard.meta')}
        actions={ACTIONS}
      >
        <ImageVariations
          label={t('gallery.imageStudio.imageVariations.label')}
          images={variations(images)}
          selectedId={chosen}
          onSelect={setChosen}
        />
      </ImageGenerationCard>
      <ImageGenerationCard prompt={PROMPT} status="pending">
        <ImageVariations
          label={t('gallery.imageStudio.imageVariations.label')}
          images={[]}
          onSelect={noop}
          pending={4}
        />
      </ImageGenerationCard>
      <ImageGenerationCard prompt={PROMPT} status="error" error={t('gallery.imageStudio.imageGenerationCard.error')}>
        {null}
      </ImageGenerationCard>
    </Stack>
  );
}

export function ImageStudioSection() {
  const images = useSampleImages(2);
  return (
    <GallerySection name="image-studio" title={t('gallery.imageStudio.title')}>
      <Specimen caption={t('gallery.imageStudio.imageOption.caption')}>
        <Inline gap="3" align="start">
          {[0, 1].map((index) => (
            <ImageOption
              key={index}
              src={images[index] ?? null}
              alt={PROMPT}
              label={t('gallery.imageStudio.imageOption.option', { index: String(index + 1) })}
              selected={index === 0}
              onSelect={noop}
              aspect={SAMPLE.width / SAMPLE.height}
              {...(index === 0 ? { badge: t('gallery.imageStudio.imageOption.upscaled') } : {})}
            />
          ))}
          <ImageOption
            src={null}
            alt={PROMPT}
            label={t('gallery.imageStudio.imageOption.option', { index: '3' })}
            selected={false}
            onSelect={noop}
          />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.imageStudio.imageVariations.caption')}>
        <VariationsDemo />
      </Specimen>
      <Specimen caption={t('gallery.imageStudio.imageGenerationCard.caption')}>
        <CardDemo />
      </Specimen>
      {/* @gen:specimens:image-studio */}
    </GallerySection>
  );
}
