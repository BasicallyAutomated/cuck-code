/**
 * Mode ceilings: what a person may use is decided from their own permission keys, never from anyone else's. Moved
 * here from the presence module (L.3): forks (A5.13) hold a fork to the forker's ceiling with `lowerMode`, and they
 * are kept when presence is not. server/features/presence/modes.ts re-exports these.
 */
import { MODES, MODE_CEILING_KEYS, type Mode } from '@cuckcode/agent-runtime';

/** The lowest of two modes, by the order of what they allow. */
export const lowerMode = (a: Mode, b: Mode): Mode => (MODES.indexOf(a) <= MODES.indexOf(b) ? a : b);

/** The highest mode a person's permission keys allow (`has` answers one key); the three unguarded modes need none. */
export async function ceilingFromKeys(has: (key: string) => Promise<boolean>): Promise<Mode> {
  if (await has(MODE_CEILING_KEYS.bypass)) return 'bypass';
  if (await has(MODE_CEILING_KEYS.auto)) return 'auto';
  return 'acceptEdits';
}
