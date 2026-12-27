import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ReactionData } from '@cuckcode/ui/internal/types.ts';
import { formatNames } from '@cuckcode/ui/internal/Chat/format.ts';
import { ReactionBar } from './ReactionBar.tsx';

afterEach(cleanup);

const robin = t('gallery.chatKit.people.robin');
const sam = t('gallery.chatKit.people.sam');
const REACTIONS: readonly ReactionData[] = [
  { emoji: '👍', count: 3, reactedByMe: true, reactors: [robin, sam] },
  { emoji: '🎉', count: 1, reactedByMe: false },
];

describe('ReactionBar', () => {
  it('names each pill by emoji, count and reactors, and presses yours', () => {
    render(<ReactionBar reactions={REACTIONS} onToggle={vi.fn()} />);
    expect(screen.getByRole('toolbar', { name: t('ui.chat.reactions.label') })).toBeInTheDocument();
    const thumbs = screen.getByRole('button', {
      name: t('ui.chat.reactions.named.other', {
        emoji: '👍',
        count: '3',
        people: formatNames([t('ui.chat.you'), robin, sam]),
      }),
    });
    expect(thumbs).toHaveAttribute('aria-pressed', 'true');
    const party = screen.getByRole('button', {
      name: t('ui.chat.reactions.anonymous.one', { emoji: '🎉', count: '1' }),
    });
    expect(party).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: t('ui.chat.reactions.add') })).toBeNull();
  });

  it('is one tab stop; arrow keys move between pills; Enter toggles', async () => {
    const onToggle = vi.fn();
    render(<ReactionBar reactions={REACTIONS} onToggle={onToggle} onAdd={vi.fn()} />);
    await userEvent.tab();
    const [first, second] = screen.getAllByRole('button');
    expect(first).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(second).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onToggle).toHaveBeenCalledWith('🎉');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: t('ui.chat.reactions.add') })).toHaveFocus();
  });

  it('adds a reaction from the emoji picker, then closes it', async () => {
    const onAdd = vi.fn();
    render(<ReactionBar reactions={REACTIONS} onToggle={vi.fn()} onAdd={onAdd} recentEmoji={['🔥']} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.chat.reactions.add') }));
    const dialog = await screen.findByRole('dialog', { name: t('ui.chat.reactions.add') });
    const fire = await screen.findByRole('button', { name: 'Fire' });
    expect(dialog).toContainElement(fire);
    await userEvent.click(fire);
    expect(onAdd).toHaveBeenCalledWith('🔥');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('renders nothing with no reactions and no way to add one', () => {
    const { container } = render(<ReactionBar reactions={[]} onToggle={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
