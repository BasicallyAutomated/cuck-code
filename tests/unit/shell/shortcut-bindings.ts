/**
 * The app's shortcut bindings, checked for conflicts the way the registry checks them at run time
 * (src/lib/keyboard.ts › register): every chord a set of bindings takes is registered in one registry per runtime
 * and OS, as if none had a `when`, so two bindings that share a chord fail here instead of in someone's app.
 * The shell's and the zoom bindings are always in the set; a feature's test adds its own (removed with it).
 */
import { SHELL_SHORTCUT_BINDINGS, SHELL_SHORTCUT_IDS } from '../../../src/app/shell/command-palette/shortcuts.ts';
import { createShortcutRegistry, type ShortcutBindings, type ShortcutTarget } from '../../../src/lib/keyboard.ts';
import type { OsName } from '../../../src/platform/types.ts';
import { ZOOM_SHORTCUT_BINDINGS, ZOOM_SHORTCUT_IDS } from '../../../src/theme/shortcuts.ts';

export interface NamedBindings {
  readonly id: string;
  readonly bindings: ShortcutBindings;
}

/** Shortcuts the shell registers (the palette and help need `commandPalette`; the check takes them anyway). */
export const SHELL_BINDINGS: readonly NamedBindings[] = [
  ...(Object.keys(SHELL_SHORTCUT_IDS) as (keyof typeof SHELL_SHORTCUT_IDS)[]).map((name) => ({
    id: SHELL_SHORTCUT_IDS[name],
    bindings: SHELL_SHORTCUT_BINDINGS[name],
  })),
  ...(Object.keys(ZOOM_SHORTCUT_IDS) as (keyof typeof ZOOM_SHORTCUT_IDS)[]).map((name) => ({
    id: ZOOM_SHORTCUT_IDS[name],
    bindings: ZOOM_SHORTCUT_BINDINGS[name],
  })),
];

const RUNTIMES: readonly ShortcutTarget[] = ['web', 'tauri'];
const SYSTEMS: readonly OsName[] = ['macos', 'windows', 'linux'];

/** Registers `bindings` (no `when`) on every runtime and OS; throws the registry's conflict error. */
export function registerAll(bindings: readonly NamedBindings[]): void {
  for (const runtime of RUNTIMES) {
    for (const os of SYSTEMS) {
      const registry = createShortcutRegistry({ runtime, os, getOpenPopups: () => [] });
      for (const { id, bindings: chords } of bindings) {
        registry.register({ id, bindings: chords, handler: () => undefined });
      }
    }
  }
}
