import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { MaskCanvasHandle } from '../../types.ts';
import { MaskCanvas } from './MaskCanvas.tsx';

afterEach(cleanup);

const LABEL = t('gallery.imageEditing.maskCanvas.label');

describe('MaskCanvas', () => {
  it('a named painting surface, described by the keyboard hint, with the picture under it', () => {
    render(
      <MaskCanvas
        src="blob:picture"
        alt={t('gallery.imageStudio.prompt')}
        width={40}
        height={30}
        label={LABEL}
        tool="brush"
        brushSize={0.1}
      />,
    );
    const surface = screen.getByRole('application', { name: LABEL });
    expect(surface).toHaveAccessibleDescription(t('ui.image.keyboardHint'));
    expect(surface).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('img', { name: t('gallery.imageStudio.prompt') })).toBeInTheDocument();
  });

  it('draws a crop frame of the given shape, and hands out a handle', () => {
    const ref = createRef<MaskCanvasHandle>();
    const onChange = vi.fn();
    const { container } = render(
      <MaskCanvas
        ref={ref}
        src="blob:picture"
        alt={t('gallery.imageStudio.prompt')}
        width={40}
        height={40}
        label={LABEL}
        tool="eraser"
        brushSize={0.1}
        frame={2}
        onChange={onChange}
      />,
    );
    const frame = container.querySelector<HTMLElement>('[class*="frame"]');
    expect(frame?.style.height).toBe('50%');
    expect(typeof ref.current?.toBlob).toBe('function');
    // jsdom has no 2D context: clearing still reports an empty mask.
    ref.current?.clear();
    expect(onChange).toHaveBeenCalledWith(false);
    // Keys never throw without a context either.
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('application'), { key: ' ' });
  });
});
