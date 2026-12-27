import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { CodeSearchOptions } from '../../types.ts';
import { SearchQueryBar } from './SearchQueryBar.tsx';

afterEach(cleanup);

const OPTIONS: CodeSearchOptions = { caseSensitive: false, regex: false, include: '' };

describe('SearchQueryBar', () => {
  it('is a search landmark; Enter in the query searches, typing alone does not', () => {
    const onSearch = vi.fn();
    const onQueryChange = vi.fn();
    render(
      <SearchQueryBar
        query="add"
        onQueryChange={onQueryChange}
        options={OPTIONS}
        onOptionsChange={vi.fn()}
        onSearch={onSearch}
      />,
    );
    expect(screen.getByRole('search', { name: t('ui.codeWorkspace.search.label') })).toBeInTheDocument();
    const query = screen.getByRole('searchbox', { name: t('ui.codeWorkspace.search.label') });
    fireEvent.change(query, { target: { value: 'adds' } });
    expect(onQueryChange).toHaveBeenCalledWith('adds');
    expect(onSearch).not.toHaveBeenCalled();
    fireEvent.submit(query.closest('form') as HTMLFormElement);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('the toggles and the include pattern change the options', () => {
    const onOptionsChange = vi.fn();
    render(
      <SearchQueryBar
        query="add"
        onQueryChange={vi.fn()}
        options={OPTIONS}
        onOptionsChange={onOptionsChange}
        onSearch={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: t('ui.codeWorkspace.search.regex') }));
    expect(onOptionsChange).toHaveBeenLastCalledWith({ ...OPTIONS, regex: true });
    fireEvent.click(screen.getByRole('checkbox', { name: t('ui.codeWorkspace.search.caseSensitive') }));
    expect(onOptionsChange).toHaveBeenLastCalledWith({ ...OPTIONS, caseSensitive: true });
    fireEvent.change(screen.getByRole('textbox', { name: t('ui.codeWorkspace.search.include') }), {
      target: { value: 'src/**' },
    });
    expect(onOptionsChange).toHaveBeenLastCalledWith({ ...OPTIONS, include: 'src/**' });
  });

  it('an empty query never searches', () => {
    const onSearch = vi.fn();
    render(
      <SearchQueryBar
        query=" "
        onQueryChange={vi.fn()}
        options={OPTIONS}
        onOptionsChange={vi.fn()}
        onSearch={onSearch}
      />,
    );
    expect(screen.getByRole('button', { name: t('ui.codeWorkspace.search.submit') })).toBeDisabled();
    fireEvent.submit(screen.getByRole('searchbox').closest('form') as HTMLFormElement);
    expect(onSearch).not.toHaveBeenCalled();
  });
});
