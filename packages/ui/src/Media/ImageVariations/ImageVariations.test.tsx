import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ImageVariations } from './ImageVariations.tsx';

afterEach(cleanup);

const LABEL = t('gallery.imageStudio.imageVariations.label');
const PROMPT = t('gallery.imageStudio.prompt');
const image = (id: string) => ({ id, src: `blob:${id}`, alt: PROMPT, width: 4, height: 3 });

describe('ImageVariations', () => {
  it('one option per picture, numbered, the chosen one pressed; choosing calls back with its id', async () => {
    const onSelect = vi.fn();
    render(<ImageVariations label={LABEL} images={[image('a'), image('b')]} selectedId="b" onSelect={onSelect} />);
    expect(screen.getByRole('group', { name: LABEL })).not.toHaveAttribute('aria-busy');
    const first = screen.getByRole('button', { name: t('ui.image.variation', { index: '1', count: '2' }) });
    expect(first).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: t('ui.image.variation', { index: '2', count: '2' }) })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(first);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('is busy with placeholders while more are coming', () => {
    const { container } = render(<ImageVariations label={LABEL} images={[]} onSelect={vi.fn()} pending={3} />);
    expect(screen.getByRole('group', { name: LABEL })).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('[data-ui="image-placeholder"]')).toHaveLength(3);
  });
});
