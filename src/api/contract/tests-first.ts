/**
 * Tests-first mode over the API (A5.10; DESIGN.md › Harness ideas › Getting it right 5): an optional per-session
 * mode in which the agent writes the failing tests first, the session's person approves them as the specification,
 * and only then does it implement. The rules are the pure policy in packages/agent-runtime/src/modes/tests-first.ts;
 * the server is server/features/tests-first.
 *
 *  - `getCodeSessionTestsFirst`: the session's mode as its card shows it; `on: false` when the mode is off.
 *  - `setCodeSessionTestsFirst`: the composer's switch. On starts the mode in `writing` (the tree as it is now is the
 *    task's base); off ends it. Only the session's own person may switch it.
 *  - `answerCodeSessionTestsFirst`: the person's answer to the card (approve, ask for changes, reject). A refusal the
 *    policy names (nothing waits, not the session's person, no note) is `conflict` with the reason as its message.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_TESTS_FIRST_PHASES = ['writing', 'awaiting_approval', 'implementing', 'reapproval', 'done'] as const;
export type CodeTestsFirstPhase = (typeof CODE_TESTS_FIRST_PHASES)[number];

/** One test file of the specification: how its proof run went, and its content hash. */
export interface CodeTestsFirstTest {
  /** Root-relative. */
  readonly path: string;
  /** The proof run's counts (zeros before a proof). */
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly crashed: boolean;
  /** The file's content hash when the proof ran: what an approval pins. */
  readonly hash: string | null;
  /** The approved hash; null until the person approves. */
  readonly approvedHash: string | null;
}

export interface CodeTestsFirst {
  readonly sessionId: Id;
  readonly on: boolean;
  /** Null while the mode is off. */
  readonly phase: CodeTestsFirstPhase | null;
  readonly tests: readonly CodeTestsFirstTest[];
  readonly approvedAt: IsoTimestamp | null;
  /** Approved tests that changed since the approval (`reapproval`). */
  readonly changed: readonly string[];
  /** What the person last asked the agent to change. */
  readonly feedback: string | null;
  /** Why the last check at a turn's end refused (tests that already pass, a source change); null when none did. */
  readonly refusal: string | null;
  /** Whether the caller may answer the card (they are the session's person and something waits for them). */
  readonly canAnswer: boolean;
  readonly updatedAt: IsoTimestamp | null;
}

export interface SetCodeTestsFirstRequest {
  readonly on: boolean;
}

export type CodeTestsFirstAnswer =
  | { readonly kind: 'approve' }
  | { readonly kind: 'edit'; readonly note: string }
  | { readonly kind: 'reject'; readonly reason: string };

export const testsFirstApi = defineApi({
  endpoints: {
    getCodeSessionTestsFirst: endpoint.get('/v1/code/sessions/:sessionId/tests-first').returns<CodeTestsFirst>(),
    setCodeSessionTestsFirst: endpoint
      .put('/v1/code/sessions/:sessionId/tests-first')
      .body<SetCodeTestsFirstRequest>()
      .returns<CodeTestsFirst>(),
    answerCodeSessionTestsFirst: endpoint
      .post('/v1/code/sessions/:sessionId/tests-first/answer')
      .body<CodeTestsFirstAnswer>()
      .returns<CodeTestsFirst>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeSessionTestsFirst: (sessionId: Id, options?: RequestOptions) =>
      request('getCodeSessionTestsFirst', { path: { sessionId } }, options),
    /** The composer's switch: on starts the mode (the tree as it is now is the base), off ends it. */
    setCodeSessionTestsFirst: (sessionId: Id, body: SetCodeTestsFirstRequest, options?: RequestOptions) =>
      request('setCodeSessionTestsFirst', { path: { sessionId }, body }, options),
    /** The person's answer to the card; `conflict` names the policy's reason. */
    answerCodeSessionTestsFirst: (sessionId: Id, body: CodeTestsFirstAnswer, options?: RequestOptions) =>
      request('answerCodeSessionTestsFirst', { path: { sessionId }, body }, options),
    // @gen:client
  }),
});
