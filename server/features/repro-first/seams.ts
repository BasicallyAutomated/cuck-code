/**
 * The proof's mutants (./verify-repro-first.test.ts): each breaks one rule of the running service, so the proof shows
 * it would notice. Never set outside a test.
 *
 *   negativeControlSkipped   a repro is accepted without running it on the pre-fix tree
 *   ranOnCurrentTree         the repro runs on the tree as it is now, not on the code as it was
 */
import type { ReproFirstBreaks } from './service.ts';

export const REPRO_FIRST_MUTANTS = ['negativeControlSkipped', 'ranOnCurrentTree'] as const;
export type ReproFirstMutant = (typeof REPRO_FIRST_MUTANTS)[number];

let mutant: ReproFirstMutant | null = null;

export function setReproFirstMutant(next: ReproFirstMutant | null): void {
  mutant = next;
}

/** What the running service breaks now (nothing, unless a test set a mutant). */
export const reproFirstBreaks = (): ReproFirstBreaks => (mutant === null ? {} : { [mutant]: true });
