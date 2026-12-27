import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ImageMaskEditor } from './ImageMaskEditor.tsx';

afterEach(cleanup);

describe('ImageMaskEditor', () => {
  it('the tools drive the canvas: tool, size and Clear', async () => {
    const onToolChange = vi.fn();
    const onMaskChange = vi.fn();
    render(
      <ImageMaskEditor
        src="blob:picture"
        alt={t('gallery.imageStudio.prompt')}
        width={40}
        height={30}
        label={t('gallery.imageEditing.imageMaskEditor.label')}
        tool="brush"
        onToolChange={onToolChange}
        brushSize={0.08}
        onBrushSizeChange={vi.fn()}
        onMaskChange={onMaskChange}
      />,
    );
    expect(screen.getByRole('group', { name: t('ui.image.tools') })).toBeInTheDocument();
    expect(
      screen.getByRole('application', { name: t('gallery.imageEditing.imageMaskEditor.label') }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.image.eraser') }));
    expect(onToolChange).toHaveBeenCalledWith('eraser');
    expect(screen.getByText(t('ui.image.brushSize'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.image.clear') }));
    expect(onMaskChange).toHaveBeenCalledWith(false);
  });
});
