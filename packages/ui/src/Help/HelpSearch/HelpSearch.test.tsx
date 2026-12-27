import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { HelpArticleSummary } from '../../types.ts';
import { HelpSearch } from './HelpSearch.tsx';

afterEach(cleanup);

const ARTICLES: readonly HelpArticleSummary[] = [
  { id: 'shortcuts', title: 'Keyboard shortcuts' },
  { id: 'themes', title: 'Change the theme' },
];

function Harness({ onOpen }: { readonly onOpen: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const results = ARTICLES.filter((article) => article.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <HelpSearch query={query} onQueryChange={setQuery} results={results} onOpen={onOpen} />;
}

describe('HelpSearch', () => {
  it('is a search landmark with a labelled field, and lists nothing until a query', () => {
    render(<Harness onOpen={vi.fn()} />);
    expect(screen.getByRole('search')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: t('ui.help.search.label') })).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('counts and lists the matches as the query changes, and says when nothing matches', async () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    const field = screen.getByRole('searchbox', { name: t('ui.help.search.label') });
    await userEvent.type(field, 'theme');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.help.search.results.one', { count: '1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change the theme' }));
    expect(onOpen).toHaveBeenCalledWith('themes');
    await userEvent.clear(field);
    await userEvent.type(field, 'zebra');
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.help.search.none', { query: 'zebra' }));
  });

  it('stays quiet while results are on the way', () => {
    render(<HelpSearch query="theme" onQueryChange={vi.fn()} results={[]} onOpen={vi.fn()} busy />);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
