import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { domainOf, initialOf } from '@cuckcode/ui/internal/Chat/format.ts';
import { SourceList } from './SourceList.tsx';

afterEach(cleanup);

function nth<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`no item ${String(index)}`);
  return value;
}

describe('source domains', () => {
  it('drops www and falls back to the raw text', () => {
    expect(domainOf('https://www.example.org/a')).toBe('example.org');
    expect(domainOf('not a url')).toBe('not a url');
    expect(initialOf('https://journal.example.com')).toBe('J');
  });
});

describe('SourceList', () => {
  it('starts as one strip naming the count, and opens to the list', () => {
    render(
      <SourceList
        sources={[
          { id: 'a', title: 'First source', url: 'https://www.example.org/a' },
          { id: 'b', title: 'Second source', url: 'https://news.example.com/b' },
        ]}
      />,
    );
    const strip = screen.getByRole('button', { name: /2 sources/ });
    expect(strip).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: t('ui.sourceList.label') })).toBeNull();
    fireEvent.click(strip);
    expect(strip).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('list', { name: t('ui.sourceList.label') })).toBeVisible();
  });

  it('is a named, ordered list of external links with their domains and initials', () => {
    render(
      <SourceList
        sources={[
          { id: 'a', title: 'First source', url: 'https://www.example.org/a' },
          { id: 'b', title: 'Second source', url: 'https://news.example.com/b' },
        ]}
        defaultOpen
      />,
    );
    const list = screen.getByRole('list', { name: t('ui.sourceList.label') });
    expect(list.tagName).toBe('OL');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    const second = nth(items, 1);
    expect(within(second).getByRole('link', { name: /Second source/ })).toHaveAttribute(
      'href',
      'https://news.example.com/b',
    );
    expect(second).toHaveTextContent('news.example.com');
    expect(second).toHaveTextContent('N');
  });
});
