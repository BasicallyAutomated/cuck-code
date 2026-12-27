/**
 * The proof's mutants (./verify-test-guard.test.ts): each breaks one rule of the running record, so the proof shows it
 * would notice. Never set outside a test.
 *
 *   turnEndOff     the turn's end compares nothing: a test changed through a shell command goes through
 *   existingIsNow  "existing" is what is on disk now: a test removed with `rm` and written back passes as new
 */
import type { TestGuardBreaks } from './service.ts';

export const TEST_GUARD_MUTANTS = ['turnEndOff', 'existingIsNow'] as const;
export type TestGuardMutant = (typeof TEST_GUARD_MUTANTS)[number];

let mutant: TestGuardMutant | null = null;

export function setTestGuardMutant(next: TestGuardMutant | null): void {
  mutant = next;
}

/** What the running record breaks now (nothing, unless a test set a mutant). */
export const testGuardBreaks = (): TestGuardBreaks => (mutant === null ? {} : { [mutant]: true });
