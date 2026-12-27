import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { RichTextSlashCommand } from '../../types.ts';
import { matchSlashCommands, richTextSlashCommands } from '../RichTextEditor/commands.ts';
import { SlashCommandMenu } from './SlashCommandMenu.tsx';

afterEach(cleanup);

function Host({
  commands,
  onSelect,
}: {
  readonly commands: readonly RichTextSlashCommand[];
  readonly onSelect: (command: RichTextSlashCommand) => void;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={anchor}>/</span>
      <SlashCommandMenu
        open
        commands={commands}
        activeIndex={1}
        listId="slash"
        onSelect={onSelect}
        onClose={vi.fn()}
        anchor={anchor}
      />
    </>
  );
}

describe('SlashCommandMenu', () => {
  it('lists the blocks with their descriptions, the highlighted one selected, and picks with a pointer', async () => {
    const onSelect = vi.fn();
    const commands = richTextSlashCommands().slice(0, 3);
    render(<Host commands={commands} onSelect={onSelect} />);
    const list = await screen.findByRole('listbox', { name: t('ui.richText.slash.label') });
    expect(list).toBeInTheDocument();
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveTextContent(t('ui.richText.slash.heading1'));
    await userEvent.click(options[2] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith(commands[2]);
  });

  it('says so when nothing matches', async () => {
    render(<Host commands={[]} onSelect={vi.fn()} />);
    expect(await screen.findByText(t('ui.richText.slash.empty'))).toBeInTheDocument();
  });

  it('matches by name, id start and keyword', () => {
    const all = richTextSlashCommands();
    expect(matchSlashCommands(all, 'todo').map((command) => command.id)).toEqual(['taskList']);
    expect(matchSlashCommands(all, 'h2').map((command) => command.id)).toEqual(['heading2']);
    expect(matchSlashCommands(all, '').length).toBe(all.length);
  });
});
