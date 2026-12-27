import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { HelpArticleSummary } from '../../types.ts';
import { HelpArticleList } from './HelpArticleList.tsx';

afterEach(cleanup);

const ARTICLES: readonly HelpArticleSummary[] = [
  { id: 'a', title: 'Start a conversation', summary: 'Ask anything.', category: 'Chat' },
  { id: 'b', title: 'Keyboard shortcuts', category: 'Basics' },
];

describe('HelpArticleList', () => {
  it('is a named list of buttons, each named by its title and described by its summary and category', async () => {
    const onOpen = vi.fn();
    render(
      <HelpArticleList
        label={t('gallery.help.helpArticleList.label')}
        title={t('gallery.help.helpArticleList.title')}
        articles={ARTICLES}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole('heading', { name: t('gallery.help.helpArticleList.title') })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: t('gallery.help.helpArticleList.label') })).toBeInTheDocument();
    const first = screen.getByRole('button', { name: 'Start a conversation' });
    expect(first).toHaveAccessibleDescription('Ask anything. Chat');
    await userEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('shows the empty line, or nothing, when there are no articles', () => {
    const { container, rerender } = render(
      <HelpArticleList label={t('gallery.help.helpArticleList.label')} articles={[]} onOpen={vi.fn()} />,
    );
    expect(container.textContent).toBe('');
    rerender(
      <HelpArticleList
        label={t('gallery.help.helpArticleList.label')}
        articles={[]}
        onOpen={vi.fn()}
        empty={t('gallery.help.helpArticleList.empty')}
      />,
    );
    expect(screen.getByText(t('gallery.help.helpArticleList.empty'))).toBeInTheDocument();
  });

  it('leaves the category out with hideCategory', () => {
    render(
      <HelpArticleList
        label={t('gallery.help.helpArticleList.label')}
        articles={ARTICLES}
        onOpen={vi.fn()}
        hideCategory
      />,
    );
    expect(screen.queryByText('Chat')).toBeNull();
  });

  it('marks a new entry in its name and shows its icon', () => {
    const { container } = render(
      <HelpArticleList
        label={t('gallery.help.helpArticleList.label')}
        articles={[{ id: 'news', title: 'What’s new', icon: 'whatsNew', unread: true }]}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: `What’s new ${t('ui.unreadDot.label')}` })).toBeInTheDocument();
    expect(container.querySelector('[data-ui="unread-dot"]')).not.toBeNull();
  });
});
