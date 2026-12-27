import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMOJI_CATEGORIES, loadEmojiCatalog } from './emoji-catalog.ts';
import { t } from '../../../../src/copy/index.ts';
import { EmojiPicker } from './EmojiPicker.tsx';

afterEach(cleanup);

/** The picker's grid once the catalog has loaded. */
async function grid(): Promise<HTMLElement> {
  return screen.findByRole('grid');
}

describe('emoji catalog', () => {
  it('holds about 120 named emoji, each once, in every category', async () => {
    const catalog = await loadEmojiCatalog();
    expect(catalog.categories.map((category) => category.id)).toEqual([...EMOJI_CATEGORIES]);
    const all = catalog.categories.flatMap((category) => category.entries);
    expect(all.length).toBeGreaterThanOrEqual(110);
    expect(all.length).toBeLessThanOrEqual(130);
    expect(catalog.byEmoji.size).toBe(all.length);
    for (const entry of all) expect(entry.name).toMatch(/^\p{Lu}/u);
  });
});

describe('EmojiPicker', () => {
  it('loads lazily, then shows the first category as tabs with a named grid', async () => {
    render(<EmojiPicker onSelect={vi.fn()} />);
    expect(screen.getByText(t('ui.chat.emoji.loading'))).toBeInTheDocument();
    const emojiGrid = await grid();
    expect(emojiGrid).toHaveAccessibleName(t('ui.chat.emoji.categories.smileys'));
    expect(screen.getByRole('tablist', { name: t('ui.chat.emoji.label') })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(EMOJI_CATEGORIES.length);
    expect(screen.getByRole('tab', { name: t('ui.chat.emoji.categories.smileys') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('puts "Recently used" first when the app passes recent emoji', async () => {
    render(<EmojiPicker onSelect={vi.fn()} recent={['🔥', '👍', 'not-an-emoji']} />);
    const emojiGrid = await grid();
    expect(emojiGrid).toHaveAccessibleName(t('ui.chat.emoji.categories.recent'));
    expect(
      within(emojiGrid)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['🔥', '👍']);
  });

  it('searches names and keywords, says when nothing matches', async () => {
    render(<EmojiPicker onSelect={vi.fn()} />);
    await grid();
    const search = screen.getByRole('searchbox', { name: t('ui.chat.emoji.search') });
    await userEvent.type(search, 'celebrate');
    const results = within(screen.getByRole('grid', { name: t('ui.chat.emoji.label') })).getAllByRole('button');
    expect(results.map((button) => button.textContent)).toContain('🎉');
    expect(screen.queryByRole('tablist')).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'zzzz');
    expect(screen.getByText(t('ui.chat.emoji.empty'))).toBeInTheDocument();
  });

  it('is a grid with one tab stop: ArrowDown from search enters it, arrows move, Enter picks', async () => {
    const onSelect = vi.fn();
    render(<EmojiPicker onSelect={onSelect} />);
    const emojiGrid = await grid();
    const cells = within(emojiGrid).getAllByRole('button');
    expect(cells.filter((cell) => cell.tabIndex === 0)).toHaveLength(1);
    const search = screen.getByRole('searchbox');
    search.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(cells[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(cells[1]).toHaveFocus();
    // jsdom has no layout: the grid keeps its default eight columns.
    await userEvent.keyboard('{ArrowDown}');
    expect(cells[9]).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(cells[8]).toHaveFocus();
    await userEvent.keyboard('{Control>}{End}{/Control}');
    expect(cells.at(-1)).toHaveFocus();
    await userEvent.keyboard('{Control>}{Home}{/Control}');
    expect(cells[0]).toHaveFocus();
    expect(within(emojiGrid).getAllByRole('row')[0]).toContainElement(cells[0] ?? null);
    await userEvent.keyboard('{ArrowUp}');
    expect(search).toHaveFocus();
    cells[2]?.focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith(cells[2]?.textContent);
  });
});
