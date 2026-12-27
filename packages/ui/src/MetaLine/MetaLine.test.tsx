import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { MetaLine } from './MetaLine.tsx';

afterEach(cleanup);

describe('MetaLine', () => {
  it('lists each fact, hides the separators and renders a time as <time>', () => {
    const { container } = render(
      <MetaLine
        items={[
          { id: 'model', label: t('gallery.agents.sample.model') },
          { id: 'name', label: t('gallery.agents.sample.toolName'), mono: true },
          { id: 'updated', label: t('gallery.agents.sample.updated'), time: '2026-10-12T09:30:00Z' },
        ]}
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(t('gallery.agents.sample.model'))).toBeInTheDocument();
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe('2026-10-12T09:30:00Z');
    const separators = container.querySelectorAll('[aria-hidden="true"]');
    expect(separators).toHaveLength(2);
  });

  it('without separators: a named list; a terse fact reads its accessible label; a tone inks a fact', () => {
    const c = (text: string): CopyText => text as CopyText;
    render(
      <MetaLine
        label={c('Details')}
        separator="none"
        items={[
          { id: 'due', icon: 'calendar', label: c('Due Oct 3'), tone: 'danger' },
          { id: 'comments', label: c('4'), accessibleLabel: c('4 comments') },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Details' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).not.toHaveTextContent(t('ui.metaLine.separator'));
    expect(items[1]).toHaveTextContent('4 comments');
    expect(within(items[1] as HTMLElement).getByText('4')).toHaveAttribute('aria-hidden', 'true');
  });

  it('a fact’s title is its tooltip, on its text or its time; none without one', () => {
    const c = (text: string): CopyText => text as CopyText;
    const { container } = render(
      <MetaLine
        items={[
          { id: 'heard', label: c('Last heard 2 minutes ago'), title: 'Dec 6, 2026, 9:58 AM' },
          { id: 'updated', label: c('Updated'), time: '2026-10-12T09:30:00Z', title: 'Oct 12, 2026, 9:30 AM' },
          { id: 'plain', label: c('AutoHUB 0.2.0') },
        ]}
      />,
    );
    expect(screen.getByText('Last heard 2 minutes ago')).toHaveAttribute('title', 'Dec 6, 2026, 9:58 AM');
    expect(container.querySelector('time')).toHaveAttribute('title', 'Oct 12, 2026, 9:30 AM');
    expect(screen.getByText('AutoHUB 0.2.0')).not.toHaveAttribute('title');
  });

  it('renders nothing without facts', () => {
    const { container } = render(<MetaLine items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
