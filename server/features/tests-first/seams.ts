/**
 * The proof's mutants (./verify-tests-first.test.ts through ./testing/child.ts): each breaks one rule in the running
 * app, so the proof shows it would notice. Never set outside a test.
 *
 *   gateSkipped        the session's tool host never asks the mode before an edit
 *   approvedEditable   the policy lets an approved test be edited while implementing
 */
import { decideTestsFirstAction, TESTS_FIRST_POLICY, type TestsFirstPolicy } from '@cuckcode/agent-runtime';

export const TESTS_FIRST_MUTANTS = ['gateSkipped', 'approvedEditable'] as const;
export type TestsFirstMutant = (typeof TESTS_FIRST_MUTANTS)[number];

let mutant: TestsFirstMutant | null = null;

export function setTestsFirstMutant(next: TestsFirstMutant | null): void {
  mutant = next;
}

export const gateSkipped = (): boolean => mutant === 'gateSkipped';

/** The policy the server runs: the real one, unless a mutant is set. */
export function testsFirstPolicy(): TestsFirstPolicy {
  if (mutant !== 'approvedEditable') return TESTS_FIRST_POLICY;
  return {
    ...TESTS_FIRST_POLICY,
    decideAction: (input) => (input.record?.phase === 'implementing' ? { allow: true } : decideTestsFirstAction(input)),
  };
}
