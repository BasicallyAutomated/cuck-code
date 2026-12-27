/**
 * ImageMaskEditor — the inpainting editor (props and when to use it: ../../types.ts), composed of library parts: a
 * tools row (a SegmentedControl Brush / Eraser, a Slider for the brush size, Clear) over a MaskCanvas. The canvas's
 * handle passes through `ref`; Clear uses it too.
 */
import { useImperativeHandle, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import { Button } from '../../Button/Button.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Slider } from '../../Slider/Slider.tsx';
import type { ImageMaskEditorProps, MaskCanvasHandle, MaskTool } from '../../types.ts';
import { MaskCanvas } from '../MaskCanvas/MaskCanvas.tsx';
import styles from './ImageMaskEditor.module.css';

const BRUSH = { min: 0.02, max: 0.25, step: 0.01 } as const;

export function ImageMaskEditor({
  onToolChange,
  onBrushSizeChange,
  onMaskChange,
  ref,
  tool,
  brushSize,
  ...canvas
}: ImageMaskEditorProps) {
  const inner = useRef<MaskCanvasHandle>(null);
  useImperativeHandle(ref, () => ({
    clear: () => inner.current?.clear(),
    toBlob: () => inner.current?.toBlob() ?? Promise.resolve(null),
  }));
  return (
    <div className={styles['editor']} data-ui="image-mask-editor">
      <div role="group" aria-label={t('ui.image.tools')} className={styles['tools']}>
        <SegmentedControl<MaskTool>
          label={t('ui.image.tool')}
          value={tool}
          options={[
            { value: 'brush', label: t('ui.image.brush'), icon: 'brush' },
            { value: 'eraser', label: t('ui.image.eraser'), icon: 'eraser' },
          ]}
          onChange={onToolChange}
        />
        <div className={styles['size']}>
          <Slider
            label={t('ui.image.brushSize')}
            value={brushSize}
            min={BRUSH.min}
            max={BRUSH.max}
            step={BRUSH.step}
            format={{ kind: 'percent' }}
            onChange={onBrushSizeChange}
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon="undo"
          onClick={() => {
            inner.current?.clear();
          }}
        >
          {t('ui.image.clear')}
        </Button>
      </div>
      <MaskCanvas
        ref={inner}
        tool={tool}
        brushSize={brushSize}
        {...canvas}
        {...(onMaskChange === undefined ? {} : { onChange: onMaskChange })}
      />
    </div>
  );
}
