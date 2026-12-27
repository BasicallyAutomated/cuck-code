/**
 * The bible's "no conflicts" rule for shortcuts, enforced: the registry refuses a chord another shortcut already
 * binds (src/lib/keyboard.ts), and the shell's own bindings take distinct chords on every runtime and OS. Each
 * feature's tests check its bindings against these (tests/unit/shell/shortcut-bindings.ts).
 */
import { describe, expect, it } from 'vitest';
import { registerAll, SHELL_BINDINGS } from './shortcut-bindings.ts';

describe('shell shortcuts', () => {
  it('take distinct chords on every runtime and OS', () => {
    expect(() => {
      registerAll(SHELL_BINDINGS);
    }).not.toThrow();
  });

  it('refuse a binding that repeats one of them', () => {
    expect(() => {
      registerAll([...SHELL_BINDINGS, { id: 'test.search', bindings: { default: 'Mod+K' } }]);
    }).toThrow(/already bound to "shell.commandPalette"/);
  });
});
