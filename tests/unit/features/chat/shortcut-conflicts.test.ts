/** The chat's shortcuts take chords no shell shortcut takes, on every runtime and OS (see the shell's test). */
import { expect, it } from 'vitest';
import { CHAT_SHORTCUT_BINDINGS, CHAT_SHORTCUT_IDS } from '../../../../src/features/chat/shortcuts.ts';
import { registerAll, SHELL_BINDINGS } from '../../shell/shortcut-bindings.ts';

it('chat shortcuts do not conflict with the shell’s', () => {
  const chat = (Object.keys(CHAT_SHORTCUT_IDS) as (keyof typeof CHAT_SHORTCUT_IDS)[]).map((name) => ({
    id: CHAT_SHORTCUT_IDS[name],
    bindings: CHAT_SHORTCUT_BINDINGS[name],
  }));
  expect(() => {
    registerAll([...SHELL_BINDINGS, ...chat]);
  }).not.toThrow();
});
