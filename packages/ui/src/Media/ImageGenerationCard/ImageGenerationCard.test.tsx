import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ImageGenerationCard } from './ImageGenerationCard.tsx';

afterEach(cleanup);

const PROMPT = t('gallery.imageStudio.prompt');

describe('ImageGenerationCard', () => {
  it('a group named by its prompt heading, with the kind, the meta and the actions', async () => {
    const upscale = vi.fn();
    render(
      <ImageGenerationCard
        prompt={PROMPT}
        kind={t('gallery.imageStudio.imageGenerationCard.kind')}
        meta={t('gallery.imageStudio.imageGenerationCard.meta')}
        actions={[{ id: 'up', label: t('gallery.imageStudio.imageGenerationCard.upscale'), onSelect: upscale }]}
      >
        <p>{t('gallery.imageStudio.imageVariations.label')}</p>
      </ImageGenerationCard>,
    );
    expect(screen.getByRole('group', { name: PROMPT })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: PROMPT })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.imageStudio.imageGenerationCard.kind'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.imageStudio.imageGenerationCard.meta'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('gallery.imageStudio.imageGenerationCard.upscale') }));
    expect(upscale).toHaveBeenCalledTimes(1);
  });

  it('pending says it is generating and is busy; an error shows instead of the meta', () => {
    const { rerender } = render(
      <ImageGenerationCard prompt={PROMPT} status="pending" meta={t('gallery.imageStudio.imageGenerationCard.meta')}>
        {null}
      </ImageGenerationCard>,
    );
    expect(screen.getByRole('group', { name: PROMPT })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(t('ui.image.generating'))).toBeInTheDocument();
    rerender(
      <ImageGenerationCard prompt={PROMPT} status="error" error={t('gallery.imageStudio.imageGenerationCard.error')}>
        {null}
      </ImageGenerationCard>,
    );
    expect(screen.getByText(t('gallery.imageStudio.imageGenerationCard.error'))).toBeInTheDocument();
  });
});
