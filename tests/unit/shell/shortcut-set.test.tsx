import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortcutsHelpDialog } from '../../../src/app/shell/command-palette/ShortcutsHelpDialog.tsx';
import { useShortcutSet, type ShortcutSetEntry } from '../../../src/app/shell/shortcut-set.ts';
import { ShortcutsContext } from '../../../src/app/shell/shortcuts.ts';
import { t } from '../../../src/copy/index.ts';
import { createShortcutRegistry, type ShortcutRegistry } from '../../../src/lib/keyboard.ts';
import { TextField, UiProvider, type CopyText } from '@cuckcode/ui';

/** A sample shortcut set: single keys and `g` sequences, the shapes the hook handles (the mail kit's set it once borrowed is gone). */
function mailShortcuts(): readonly ShortcutSetEntry[] {
  const entry = (id: string, keys: readonly string[], label: string = id): ShortcutSetEntry => ({ id, keys, label });
  return [
    entry('archive', ['e']),
    entry('star', ['s']),
    entry('goInbox', ['g', 'i'], 'Go to Inbox'),
    entry('goStarred', ['g', 's'], 'Go to Starred'),
  ];
}

const detach: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const off of detach.splice(0)) off();
});

function registry(): ShortcutRegistry {
  const shortcuts = createShortcutRegistry({ runtime: 'web', os: 'linux' });
  detach.push(shortcuts.attach(document));
  return shortcuts;
}

function Bound({
  entries,
  handlers,
  enabled = true,
}: {
  readonly entries: readonly ShortcutSetEntry[];
  readonly handlers: Readonly<Record<string, () => void>>;
  readonly enabled?: boolean;
}) {
  useShortcutSet(entries, handlers, { enabled, idPrefix: 'test.' });
  return <TextField label={'Notes' as CopyText} value="" onChange={vi.fn()} />;
}

describe('useShortcutSet', () => {
  it('fires single keys and g sequences, never while typing, and only for given handlers', async () => {
    const user = userEvent.setup();
    const shortcuts = registry();
    const archive = vi.fn();
    const star = vi.fn();
    const goStarred = vi.fn();
    render(
      <ShortcutsContext value={shortcuts}>
        <Bound entries={mailShortcuts()} handlers={{ archive, star, goStarred }} />
      </ShortcutsContext>,
    );
    await user.keyboard('e');
    expect(archive).toHaveBeenCalledOnce();
    await user.keyboard('s');
    expect(star).toHaveBeenCalledOnce();
    await user.keyboard('gs');
    expect(goStarred).toHaveBeenCalledOnce();
    expect(star).toHaveBeenCalledOnce();
    // Not bound: no handler for "reply".
    expect(shortcuts.list().some((entry) => entry.id === 'test.reply')).toBe(false);
    await user.click(screen.getByRole('textbox', { name: 'Notes' }));
    await user.keyboard('e');
    expect(archive).toHaveBeenCalledOnce();
  });

  it('unbinds when disabled', () => {
    const shortcuts = registry();
    const { rerender } = render(
      <ShortcutsContext value={shortcuts}>
        <Bound entries={mailShortcuts()} handlers={{ archive: vi.fn() }} />
      </ShortcutsContext>,
    );
    expect(shortcuts.list().map((entry) => entry.id)).toContain('test.archive');
    rerender(
      <ShortcutsContext value={shortcuts}>
        <Bound entries={mailShortcuts()} handlers={{ archive: vi.fn() }} enabled={false} />
      </ShortcutsContext>,
    );
    expect(shortcuts.list()).toEqual([]);
  });

  it('lists a sequence in the keyboard help as its keys in turn', async () => {
    const shortcuts = registry();
    const view = (open: boolean) => (
      <UiProvider>
        <ShortcutsContext value={shortcuts}>
          <Bound entries={mailShortcuts()} handlers={{ goInbox: vi.fn() }} />
          <ShortcutsHelpDialog open={open} onOpenChange={vi.fn()} />
        </ShortcutsContext>
      </UiProvider>
    );
    const { rerender } = render(view(false));
    rerender(view(true));
    const dialog = await screen.findByRole('dialog', { name: t('shell.shortcuts.title') });
    expect(dialog).toHaveTextContent('Go to Inbox');
    expect(dialog).toHaveTextContent(t('shell.shortcuts.then'));
  });
});
