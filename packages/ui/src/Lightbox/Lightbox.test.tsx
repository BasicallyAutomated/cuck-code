import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { LightboxImage } from '../types.ts';
import { constrain, zoomAround } from '../primitives/zoom.ts';
import { Lightbox } from './Lightbox.tsx';

afterEach(cleanup);

const IMAGES: readonly LightboxImage[] = [
  { id: 'a', src: 'blob:a', alt: t('gallery.lightbox.altLarge'), caption: t('gallery.lightbox.captionLarge') },
  { id: 'b', src: 'blob:b', alt: t('gallery.lightbox.altMedium') },
  { id: 'c', src: 'blob:c', alt: t('gallery.lightbox.altTouch') },
];

function Harness() {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  return <Lightbox open={open} onOpenChange={setOpen} images={IMAGES} index={index} onIndexChange={setIndex} />;
}

const zoomLevel = (): string | null =>
  screen.getByRole('img', { name: t('gallery.lightbox.altLarge') }).parentElement?.style.getPropertyValue('--_zoom') ??
  null;

describe('zoom geometry', () => {
  it('zooms around a point and keeps the picture over the stage', () => {
    const zoomed = zoomAround({ zoom: 1, x: 0, y: 0 }, 2, 100, 0);
    expect(zoomed).toEqual({ zoom: 2, x: -100, y: 0 });
    expect(constrain({ zoom: 2, x: -500, y: 300 }, 400, 200)).toEqual({ zoom: 2, x: -200, y: 100 });
    expect(constrain({ zoom: 9, x: 0, y: 0 }, 400, 200).zoom).toBe(4);
  });
});

describe('Lightbox', () => {
  it('is a named dialog showing the picture with its alt text, caption and position', async () => {
    render(<Harness />);
    const dialog = await screen.findByRole('dialog', { name: t('ui.lightbox.label') });
    expect(dialog).toHaveAttribute('data-ui', 'lightbox');
    expect(screen.getByRole('img', { name: t('gallery.lightbox.altLarge') })).toHaveAttribute('src', 'blob:a');
    expect(screen.getByText(t('gallery.lightbox.captionLarge'))).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.lightbox.position', { index: '1', count: '3' }));
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
  });

  it('arrows and the buttons move through the pictures, wrapping around', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('img', { name: t('gallery.lightbox.altMedium') })).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('img', { name: t('gallery.lightbox.altTouch') })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.lightbox.next') }));
    expect(screen.getByRole('img', { name: t('gallery.lightbox.altLarge') })).toBeInTheDocument();
  });

  it('+, - and 0 zoom; the zoom-out control stays focusable at the limit', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
    expect(zoomLevel()).toBe('1');
    await user.keyboard('+');
    expect(zoomLevel()).toBe('1.5');
    await user.keyboard('0');
    expect(zoomLevel()).toBe('1');
    await user.click(screen.getByRole('button', { name: t('ui.lightbox.zoomIn') }));
    const zoomOut = screen.getByRole('button', { name: t('ui.lightbox.zoomOut') });
    await user.click(zoomOut);
    expect(zoomLevel()).toBe('1');
    expect(zoomOut).toHaveAttribute('aria-disabled', 'true');
    expect(zoomOut).toHaveFocus();
  });

  it('Escape closes it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
