/**
 * What the mock agent's `parent` scenario says and does ("have qwen do it", parent by request, A5.63): the parent
 * names a cheap worker, checks its round itself, sends corrections for a second round, then escalates to a stronger
 * model with its reason written down, and closes with what each model did. Data only; ./parent-turn.ts plays it.
 */
import type { SubagentEscalation, SubagentRoleName, SubagentWorker } from '../../api/contract/index.ts';
import type { MockParentPrice } from './crew.ts';

interface ParentRound {
  /** The parent's brief (round 1) or its corrections (later rounds). */
  readonly message: string;
  readonly doing: string;
  readonly tokens: { readonly input: number; readonly output: number };
  readonly costUsd: number;
  /** What the worker reports for the round. */
  readonly summary: string;
}

export interface ParentScriptWorker {
  readonly role: SubagentRoleName;
  readonly title: string;
  readonly modelId: string;
  /** The server's reason for the model (the card shows the worker line instead). */
  readonly modelReason: string;
  readonly worker: Omit<SubagentWorker, 'rounds' | 'tokens' | 'escalation'>;
  readonly rounds: readonly [ParentRound, ...ParentRound[]];
}

const QWEN = 'qwen3p8-coder';
const SONNET = 'claude-sonnet-5';

export const PARENT_SCRIPT = {
  intro: "I'll plan this and have Qwen 3.8 Coder build it, then check its work and run the tests myself.",
  allowed: 2,
  /** Milliseconds between the steps (the cards move on each). */
  stepMs: 260,
  /** The parent's model and price, for the bar's "alone ≈" estimate. */
  parent: { modelId: 'claude-opus-5-5', inputUsdPerMillion: 15, outputUsdPerMillion: 75 } satisfies MockParentPrice,
  first: {
    role: 'coder',
    title: 'Parse ISO dates',
    modelId: QWEN,
    modelReason: 'Qwen 3.8 Coder (asked as "qwen 3.8"): named by the parent',
    worker: { namedModelId: QWEN, displayName: 'Qwen 3.8 Coder', asked: 'qwen 3.8' },
    rounds: [
      {
        message:
          'Goal: parseIsoDate in src/dates.ts. Touch only src/dates.ts and src/dates.test.ts. Done when `pnpm test dates` passes.',
        doing: 'edit_file src/dates.ts',
        tokens: { input: 18_400, output: 3_100 },
        costUsd: 0.006,
        summary: 'parseIsoDate added; the date tests pass.',
      },
      {
        message: 'Two tests fail when I run them: "keeps the offset" and "rolls the day over". Fix only those.',
        doing: 'run_tests pnpm test dates',
        tokens: { input: 9_200, output: 1_400 },
        costUsd: 0.003,
        summary: 'Applied the offset to the hour.',
      },
    ],
  } satisfies ParentScriptWorker,
  /** What the parent says after checking each of the first worker's rounds itself. */
  checked: [
    'I ran the tests myself: 2 of 9 fail (the time-zone ones). Sending Qwen the two failures.',
    'Still failing after its second round: the offset is applied twice. Handing it to a stronger model.',
  ],
  escalation: {
    reason: 'It failed the time-zone tests after two rounds of corrections',
    toTier: 'strong',
  } satisfies Pick<SubagentEscalation, 'reason' | 'toTier'>,
  second: {
    role: 'coder',
    title: 'Fix the time-zone offset',
    modelId: SONNET,
    modelReason: 'Claude Sonnet 5: escalated by the parent',
    worker: { namedModelId: SONNET, displayName: 'Claude Sonnet 5', asked: SONNET },
    rounds: [
      {
        message: 'parseIsoDate applies the offset twice. Fix it in src/dates.ts; `pnpm test dates` must pass.',
        doing: 'edit_file src/dates.ts',
        tokens: { input: 12_000, output: 2_200 },
        costUsd: 0.069,
        summary: 'The offset is applied once; 9 of 9 date tests pass.',
      },
    ],
  } satisfies ParentScriptWorker,
  summary:
    'Done, and checked: 9 of 9 date tests pass. Qwen 3.8 Coder wrote parseIsoDate in 2 rounds; I escalated the time-zone fix to Claude Sonnet 5 because Qwen failed those tests twice. The crew bar shows what the workers spent against me doing it alone.',
} as const;
