/**
 * A row's and a card's facts may be icon-led and spaced apart (`metaSeparator="none"`, MetaLine's `none`), so a line
 * wrapped on a phone or at 200% text never ends in a dot; by default they keep the dots between them.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ItemCard } from '../ItemCard/ItemCard.tsx';
import type { MetaItem } from '../types.ts';
import { ListRow } from './ListRow.tsx';

afterEach(cleanup);

const FACTS: MetaItem[] = [
  { id: 'model', icon: 'agent', label: t('gallery.agents.sample.model') },
  { id: 'tools', icon: 'tool', label: t('gallery.agents.sample.toolName') },
  { id: 'updated', icon: 'clock', label: t('gallery.agents.sample.updated'), time: '2026-10-12T09:30:00Z' },
];
const DOT = t('ui.metaLine.separator');
const TITLE = t('gallery.overlays.menuRename');

/** The facts list: the MetaLine inside a row or a card. */
const facts = (): HTMLElement => {
  const fact = screen.getByText(t('gallery.agents.sample.model')).closest('ul');
  if (fact === null) throw new Error('no facts list');
  return fact;
};

describe('the facts of a ListRow', () => {
  it('keep their dots by default', () => {
    render(<ListRow as="div" title={TITLE} meta={FACTS} />);
    expect(within(facts()).getAllByText(DOT)).toHaveLength(2);
  });

  it('icon-led, set apart by space: no dot to leave at a line’s end', () => {
    render(<ListRow as="div" title={TITLE} meta={FACTS} metaSeparator="none" />);
    expect(within(facts()).getAllByRole('listitem')).toHaveLength(3);
    expect(within(facts()).queryByText(DOT)).toBeNull();
  });
});

describe('the facts of an ItemCard', () => {
  for (const layout of ['stacked', 'inline'] as const) {
    it(`${layout}: dots by default, none with metaSeparator "none"`, () => {
      const { unmount } = render(<ItemCard layout={layout} title={TITLE} meta={FACTS} />);
      expect(within(facts()).getAllByText(DOT)).toHaveLength(2);
      unmount();
      render(<ItemCard layout={layout} title={TITLE} meta={FACTS} metaSeparator="none" />);
      expect(within(facts()).getAllByRole('listitem')).toHaveLength(3);
      expect(within(facts()).queryByText(DOT)).toBeNull();
    });
  }
});
