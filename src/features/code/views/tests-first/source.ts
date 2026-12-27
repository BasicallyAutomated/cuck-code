/** What the tests-first approval card needs from the server (A5.10) as a port. Mirrors server/features/tests-first. */
import { createContext, use } from 'react';

export type TestsFirstPhase = 'writing' | 'awaiting_approval' | 'implementing' | 'reapproval' | 'done';

export interface TestsFirstTest {
  readonly path: string;
  readonly total: number;
  readonly failed: number;
}

/** The mode as one session shows it; `null` from `get`: the mode is off for the session. */
export interface TestsFirstView {
  readonly phase: TestsFirstPhase;
  /** The proven tests (failing on the current code) the person is asked about. */
  readonly tests: readonly TestsFirstTest[];
  /** Approved tests that changed since the approval (`reapproval`). */
  readonly changed: readonly string[];
  /** What the person last asked the agent to change. */
  readonly feedback: string | null;
  /** Why the last check at a turn's end refused (tests that already pass, a source change); absent or null: none. */
  readonly refusal?: string | null;
}

export type TestsFirstAnswer =
  | { readonly kind: 'approve' }
  | { readonly kind: 'edit'; readonly note: string }
  | { readonly kind: 'reject'; readonly reason: string };

export interface TestsFirstSource {
  get(sessionId: string): Promise<TestsFirstView | null>;
  answer(
    sessionId: string,
    answer: TestsFirstAnswer,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
}

export const TestsFirstContext = createContext<TestsFirstSource | null>(null);

export function useTestsFirst(): TestsFirstSource {
  const source = use(TestsFirstContext);
  if (source === null) throw new Error('useTestsFirst() outside a TestsFirstContext');
  return source;
}
