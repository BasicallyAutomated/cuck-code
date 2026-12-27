import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ImageOption } from './ImageOption.tsx';

afterEach(cleanup);

const PROMPT = t('gallery.imageStudio.prompt');
const LABEL = t('gallery.imageStudio.imageOption.option', { index: '1' });

describe('ImageOption', () => {
  it('a toggle named by its label and described by the picture and the badge', async () => {
    const onSelect = vi.fn();
    render(
      <ImageOption
        src="blob:picture"
        alt={PROMPT}
        label={LABEL}
        selected
        onSelect={onSelect}
        badge={t('gallery.imageStudio.imageOption.upscaled')}
      />,
    );
    const option = screen.getByRole('button', { name: LABEL });
    expect(option).toHaveAttribute('aria-pressed', 'true');
    expect(option).toHaveAccessibleDescription(new RegExp(t('gallery.imageStudio.imageOption.upscaled')));
    await userEvent.click(option);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows the placeholder while the picture loads', () => {
    const { container } = render(
      <ImageOption src={null} alt={PROMPT} label={LABEL} selected={false} onSelect={vi.fn()} />,
    );
    expect(container.querySelector('[data-ui="image-placeholder"]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });
});
