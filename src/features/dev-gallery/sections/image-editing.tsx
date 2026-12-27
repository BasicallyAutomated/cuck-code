/**
 * The "Image editing" gallery section, made by pnpm new:component --section image-editing: the parts around a picture
 * (ImagePlaceholder, ActionBar, PromptComposer, MaskCanvas, ImageMaskEditor, MediaTile), on the gallery's painted
 * sample pictures (brand tokens, no third-party images).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useRef, useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { useSampleImages } from '../sample-images.ts';
import {
  ActionBar,
  Grid,
  ImagePlaceholder,
  Inline,
  ImageMaskEditor,
  MaskCanvas,
  MediaTile,
  Menu,
  PromptComposer,
  Select,
  Stack,
  useToast,
  type MaskCanvasHandle,
  type MaskTool,
} from '@cuckcode/ui';

const noop = (): void => undefined;
/** The sample pictures' size (sample-images.ts paints 320 × 240). */
const SAMPLE = { width: 320, height: 240 } as const;
const PROMPT = t('gallery.imageEditing.prompt');

function ComposerDemo() {
  const [value, setValue] = useState('');
  const [count, setCount] = useState('4');
  const [shape, setShape] = useState('square');
  const options = (
    <>
      <Select
        label={t('gallery.imageEditing.promptComposer.count')}
        value={count}
        options={[
          { value: '1', label: t('gallery.imageEditing.promptComposer.one') },
          { value: '4', label: t('gallery.imageEditing.promptComposer.four') },
        ]}
        onChange={setCount}
      />
      <Select
        label={t('gallery.imageEditing.promptComposer.shape')}
        value={shape}
        options={[
          { value: 'square', label: t('gallery.imageEditing.promptComposer.square') },
          { value: 'wide', label: t('gallery.imageEditing.promptComposer.wide') },
        ]}
        onChange={setShape}
      />
    </>
  );
  return (
    <Stack gap="4">
      <PromptComposer
        label={t('gallery.imageEditing.promptComposer.label')}
        value={value}
        onChange={setValue}
        placeholder={t('gallery.imageEditing.promptComposer.placeholder')}
        submitLabel={t('gallery.imageEditing.promptComposer.submit')}
        onSubmit={noop}
        options={options}
      />
      <PromptComposer
        label={t('gallery.imageEditing.promptComposer.label')}
        value={PROMPT}
        onChange={noop}
        submitLabel={t('gallery.imageEditing.promptComposer.submit')}
        onSubmit={noop}
        pending
      />
    </Stack>
  );
}

function MaskDemo() {
  const [image] = useSampleImages(1);
  return image === undefined ? null : (
    <MaskCanvas
      src={image}
      alt={PROMPT}
      {...SAMPLE}
      label={t('gallery.imageEditing.maskCanvas.label')}
      tool="brush"
      brushSize={0.08}
      frame={16 / 9}
    />
  );
}

function EditorDemo() {
  const [image] = useSampleImages(1);
  const [tool, setTool] = useState<MaskTool>('brush');
  const [size, setSize] = useState(0.08);
  const mask = useRef<MaskCanvasHandle>(null);
  return image === undefined ? null : (
    <ImageMaskEditor
      ref={mask}
      src={image}
      alt={PROMPT}
      {...SAMPLE}
      label={t('gallery.imageEditing.imageMaskEditor.label')}
      tool={tool}
      onToolChange={setTool}
      brushSize={size}
      onBrushSizeChange={setSize}
    />
  );
}

function TilesDemo() {
  const images = useSampleImages(2);
  const toast = useToast();
  const opened = (caption: string) => () => {
    toast.show({ title: t('gallery.imageEditing.mediaTile.opened', { caption }) });
  };
  const menu = (
    <Menu
      label={t('gallery.imageEditing.mediaTile.more')}
      icon="more"
      align="end"
      items={[
        { id: 'download', label: t('gallery.imageEditing.mediaTile.download'), icon: 'download', onSelect: noop },
        {
          id: 'remove',
          label: t('gallery.imageEditing.mediaTile.remove'),
          icon: 'trash',
          danger: true,
          onSelect: noop,
        },
      ]}
    />
  );
  return (
    <Grid minColumn="sm">
      <MediaTile
        src={images[0] ?? null}
        caption={PROMPT}
        detail={t('gallery.imageEditing.mediaTile.detail')}
        aspect={SAMPLE.width / SAMPLE.height}
        onOpen={opened(PROMPT)}
        actions={menu}
      />
      <MediaTile
        src={images[1] ?? null}
        kind="video"
        caption={t('gallery.imageEditing.mediaTile.videoCaption')}
        detail={t('gallery.imageEditing.mediaTile.videoDetail')}
        aspect={SAMPLE.width / SAMPLE.height}
        onOpen={opened(t('gallery.imageEditing.mediaTile.videoCaption'))}
      />
      <MediaTile src={null} caption={PROMPT} onOpen={noop} />
    </Grid>
  );
}

export function ImageEditingSection() {
  return (
    <GallerySection name="image-editing" title={t('gallery.imageEditing.title')}>
      <Specimen caption={t('gallery.imageEditing.promptComposer.caption')}>
        <ComposerDemo />
      </Specimen>
      <Specimen caption={t('gallery.imageEditing.maskCanvas.caption')}>
        <MaskDemo />
      </Specimen>
      <Specimen caption={t('gallery.imageEditing.imageMaskEditor.caption')}>
        <EditorDemo />
      </Specimen>
      <Specimen caption={t('gallery.imageEditing.mediaTile.caption')}>
        <TilesDemo />
      </Specimen>
      <Specimen caption={t('gallery.imageEditing.actionBar.caption')}>
        <ActionBar
          label={t('gallery.imageEditing.actionBar.label')}
          actions={[
            {
              id: 'save',
              label: t('gallery.imageEditing.actionBar.save'),
              icon: 'download',
              variant: 'primary',
              onSelect: noop,
            },
            {
              id: 'share',
              label: t('gallery.imageEditing.actionBar.share'),
              icon: 'link',
              disabled: true,
              onSelect: noop,
            },
            {
              id: 'remove',
              label: t('gallery.imageEditing.actionBar.remove'),
              icon: 'trash',
              variant: 'danger',
              onSelect: noop,
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.imageEditing.imagePlaceholder.caption')}>
        <Inline gap="3" align="start">
          <ImagePlaceholder />
          <ImagePlaceholder aspect={16 / 9} />
        </Inline>
      </Specimen>
      {/* @gen:specimens:image-editing */}
    </GallerySection>
  );
}
