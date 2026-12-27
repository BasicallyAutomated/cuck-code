/**
 * The image editor (capability `media.imageEditing`), shared by the chat's image replies and the Images tab: a Dialog
 * composed of library parts. What to do is a SegmentedControl:
 *  - Repaint (inpaint): the ImageMaskEditor and what to paint (the mask goes up as a PNG with the request);
 *  - Extend (outpaint): which way, and what to paint;
 *  - Crop: the shape, previewed as a frame over the picture (a MaskCanvas that does not paint).
 * Apply hands the request (and the mask) to `onApply`; the caller runs the edit and closes the dialog.
 */
import { useId, useRef, useState } from 'react';
import type { EditImageRequest, GeneratedImage, ImageAspect, OutpaintDirection } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import {
  Button,
  Dialog,
  ImageMaskEditor,
  MaskCanvas,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextField,
  useAnnounce,
  type MaskCanvasHandle,
  type MaskTool,
} from '@cuckcode/ui';
import { ASPECT_RATIOS, IMAGE_ASPECTS, OUTPAINT_DIRECTIONS } from './options.ts';

type Mode = 'inpaint' | 'outpaint' | 'crop';

export interface ImageEditorDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly image: GeneratedImage;
  /** The picture's blob: URL. */
  readonly src: string;
  readonly pending: boolean;
  readonly onApply: (request: EditImageRequest, mask: Blob | null) => void;
}

const DEFAULT_BRUSH = 0.08;

export function ImageEditorDialog({ open, onOpenChange, image, src, pending, onApply }: ImageEditorDialogProps) {
  const id = useId();
  const announce = useAnnounce();
  const mask = useRef<MaskCanvasHandle>(null);
  const [mode, setMode] = useState<Mode>('inpaint');
  const [tool, setTool] = useState<MaskTool>('brush');
  const [brush, setBrush] = useState(DEFAULT_BRUSH);
  const [painted, setPainted] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [direction, setDirection] = useState<OutpaintDirection>('all');
  const [shape, setShape] = useState<ImageAspect>('square');
  const [problem, setProblem] = useState(false);
  const promptText = prompt.trim() === '' ? {} : { prompt: prompt.trim() };

  const apply = async (): Promise<void> => {
    if (mode === 'inpaint') {
      const blob = painted ? await mask.current?.toBlob() : null;
      if (blob === null || blob === undefined) {
        setProblem(true);
        announce(t('media.editor.paintFirst'), 'assertive');
        return;
      }
      onApply({ operation: 'inpaint', ...promptText }, blob);
      return;
    }
    if (mode === 'outpaint') {
      onApply({ operation: 'outpaint', direction, ...promptText }, null);
      return;
    }
    onApply({ operation: 'crop', aspect: shape }, null);
  };

  const promptField = (
    <TextField
      id={`${id}-prompt`}
      label={t('media.editor.prompt')}
      description={t('media.editor.promptHint')}
      value={prompt}
      onChange={setPrompt}
    />
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('media.editor.title')}
      size="lg"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('media.editor.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            onClick={() => {
              void apply();
            }}
          >
            {t('media.editor.apply')}
          </Button>
        </>
      }
    >
      <Stack gap="4">
        <SegmentedControl<Mode>
          label={t('media.editor.mode')}
          value={mode}
          options={[
            { value: 'inpaint', label: t('media.editor.inpaint'), icon: 'brush' },
            { value: 'outpaint', label: t('media.editor.outpaint'), icon: 'expand' },
            { value: 'crop', label: t('media.editor.crop'), icon: 'crop' },
          ]}
          onChange={(next) => {
            setMode(next);
            setProblem(false);
          }}
        />
        {mode === 'inpaint' ? (
          <Stack gap="3">
            <ImageMaskEditor
              ref={mask}
              src={src}
              alt={image.prompt}
              width={image.width}
              height={image.height}
              label={t('media.editor.mask')}
              tool={tool}
              onToolChange={setTool}
              brushSize={brush}
              onBrushSizeChange={setBrush}
              onMaskChange={(has) => {
                setPainted(has);
                if (has) setProblem(false);
              }}
            />
            {problem ? (
              <Text size="sm" tone="danger">
                {t('media.editor.paintFirst')}
              </Text>
            ) : null}
            {promptField}
          </Stack>
        ) : null}
        {mode === 'outpaint' ? (
          <Stack gap="3">
            <Select
              id={`${id}-direction`}
              label={t('media.editor.direction')}
              value={direction}
              options={OUTPAINT_DIRECTIONS.map((value) => ({ value, label: t(`media.editor.directions.${value}`) }))}
              onChange={setDirection}
            />
            {promptField}
          </Stack>
        ) : null}
        {mode === 'crop' ? (
          <Stack gap="3">
            <Select
              id={`${id}-shape`}
              label={t('media.editor.shape')}
              value={shape}
              options={IMAGE_ASPECTS.map((value) => ({ value, label: t(`media.generation.aspect.${value}`) }))}
              onChange={setShape}
            />
            <MaskCanvas
              src={src}
              alt={image.prompt}
              width={image.width}
              height={image.height}
              label={t('media.editor.preview')}
              tool="brush"
              brushSize={DEFAULT_BRUSH}
              frame={ASPECT_RATIOS[shape]}
              interactive={false}
            />
          </Stack>
        ) : null}
      </Stack>
    </Dialog>
  );
}
