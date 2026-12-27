import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HelpArticle } from './HelpArticle.tsx';

afterEach(cleanup);

describe('HelpArticle', () => {
  it('is an article named by its title, with its body, related articles and foot', async () => {
    const onOpenRelated = vi.fn();
    render(
      <HelpArticle
        title="Change the theme"
        category="Appearance"
        related={[{ id: 'text-size', title: 'Make text bigger' }]}
        onOpenRelated={onOpenRelated}
        footer={<p>{t('gallery.help.helpArticle.footer')}</p>}
      >
        <p>{t('gallery.help.helpArticle.body')}</p>
      </HelpArticle>,
    );
    expect(screen.getByRole('article', { name: 'Change the theme' })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.help.helpArticle.body'))).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: t('ui.help.article.related') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Make text bigger' }));
    expect(onOpenRelated).toHaveBeenCalledWith('text-size');
    expect(screen.getByText(t('gallery.help.helpArticle.footer'))).toBeInTheDocument();
  });

  it('has no related section without related articles', () => {
    render(
      <HelpArticle title="Themes">
        <p>{t('gallery.help.helpArticle.body')}</p>
      </HelpArticle>,
    );
    expect(screen.queryByText(t('ui.help.article.related'))).toBeNull();
  });
});
