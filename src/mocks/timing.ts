/**
 * Simulated latencies of the mock backend (ms, before `latencyScale`). Realistic enough that loading
 * states are visible in dev, short enough that e2e suites stay fast; tests scale them (0 = immediate).
 * Variant-specific delays live with their variants (`MockVariants.loading.delayMs` doubles as the `slow`
 * delay; `MockStreamVariants.loading.firstTokenDelayMs` is the slow first token).
 */
export const MOCK_TIMING = {
  /** Every request (GET, POST, PATCH) before it answers. */
  requestMs: 120,
  /** The `slow` variant of a mutation (queries use their variant's `loading.delayMs`). */
  slowRequestMs: 1_600,
  /** POST …/messages until the stream is accepted. */
  streamAcceptMs: 180,
  /** From `message.created` to the first delta. */
  firstTokenMs: 450,
  /** Delta pacing (one delta ≈ one token). */
  tokensPerSecond: 60,
  /** The `slow` stream variant multiplies the token interval by this. */
  slowTokenFactor: 4,
  /** POST /v1/lab/suites/:id/runs: a run takes between these two (seeded per run) before it answers. */
  labRunMs: { min: 1_500, max: 2_500 },
} as const;
