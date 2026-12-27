/**
 * OpenCode as a benchmark harness: the real adapter (../../engines/opencode.ts: `opencode serve` in the attempt's
 * folder, its own config folders, an API-key sign-in) runs the prompt to the end of its turn, mode `acceptEdits` (edits
 * allowed, commands asked). Every permission prompt is answered "allow once" and COUNTED, as for the app.
 *
 * Dollars: both harnesses are priced from the SAME catalogue by the tokens each used, so with the same model a cost
 * difference is a token difference. What OpenCode reports itself is kept beside it (`reportedUsd`), never in place of
 * it: OpenCode reports $0 for a model it has no price for, and an unpriced call is never $0 here.
 */
import { catalogueOf, type Catalogue, type VendorKind } from '@cuckcode/model-routing';
import type { EngineEvent, EngineHandle } from '@cuckcode/agent-runtime';
import { EngineRefused } from '../../engines/sign-in.ts';
import type { OpenCodeEngine } from '../../engines/opencode.ts';
import { BENCHMARK_PROJECT } from './own.ts';
import { attemptSignal, Meter, type HarnessOutcome, type HarnessPort, type HarnessRun } from './harness.ts';

/** OpenCode's own provider ids for the catalogue's vendors. */
const OPENCODE_PROVIDER: Readonly<Record<VendorKind, string>> = {
  anthropic: 'anthropic',
  'openai-compatible': 'openai',
  fireworks: 'fireworks',
  ollama: 'ollama',
  local: 'local',
  cloudflare: 'cloudflare',
  aimlapi: 'aimlapi',
};

/** The `provider/model` OpenCode is asked for: the catalogue's vendor model under OpenCode's provider id. */
export function openCodeModelOf(catalogue: Catalogue, modelId: string): string {
  const entry = catalogue.get(modelId);
  if (entry === undefined) return modelId;
  const provider = OPENCODE_PROVIDER[entry.vendor];
  return `${provider}/${entry.vendorModel}`;
}

const STOP_MS = 10_000;

export interface OpenCodeHarnessOptions {
  /** The adapter, signed in through a port that answers `accountId` with an API key. */
  readonly engine: Pick<OpenCodeEngine, 'probe' | 'start' | 'prompt' | 'answer' | 'stop'>;
  /** The API-key account it signs in with: one for every model, or one per model (a key per vendor). */
  readonly accountId: string | ((modelId: string) => string);
  readonly catalogue?: Catalogue;
}

export function openCodeHarness(options: OpenCodeHarnessOptions): HarnessPort & {
  /** What OpenCode itself reported for the last attempt (null: nothing, or a message without a cost). */
  readonly lastReportedUsd: () => number | null;
} {
  const catalogue = options.catalogue ?? catalogueOf();
  let reported: number | null = null;
  return {
    kind: 'opencode',
    lastReportedUsd: () => reported,
    async run(run: HarnessRun): Promise<HarnessOutcome> {
      const meter = new Meter(run.budget.usd);
      const attempt = attemptSignal(run);
      let interventions = 0;
      let ended: Extract<EngineEvent, { type: 'ended' }> | null = null;
      reported = null;
      const outcome = (end: HarnessOutcome['end'], detail: string): HarnessOutcome => ({
        end,
        detail,
        costUsd: meter.costUsd,
        inputTokens: meter.inputTokens,
        outputTokens: meter.outputTokens,
        interventions,
      });
      const installed = await options.engine.probe(run.dir, attempt.signal).catch(() => null);
      if (installed === null) return outcome('error', 'OpenCode is not installed where the attempt runs');
      let handle: EngineHandle;
      try {
        handle = await options.engine.start(
          {
            engine: 'opencode',
            sessionId: `benchmark-${run.runId}`,
            root: run.dir,
            mode: 'acceptEdits',
            accountId: typeof options.accountId === 'string' ? options.accountId : options.accountId(run.modelId),
            modelId: openCodeModelOf(catalogue, run.modelId),
            ledger: { kind: 'automationRun', projectId: BENCHMARK_PROJECT, runId: run.runId },
            resumeId: null,
          },
          attempt.signal,
        );
      } catch (error) {
        const why = error instanceof EngineRefused ? error.reason : error instanceof Error ? error.message : 'unknown';
        return outcome('error', `OpenCode did not start: ${why}`.slice(0, 300));
      }
      const events = (async () => {
        for await (const event of handle.events) {
          if (event.type === 'permission') {
            interventions += 1;
            await options.engine.answer(handle, event.requestId, 'allow_once').catch(() => undefined);
          } else if (event.type === 'cost') {
            meter.addUsage(catalogue, run.modelId, {
              inputTokens: event.inputTokens ?? 0,
              outputTokens: event.outputTokens ?? 0,
            });
            if (event.costUsd !== null) reported = (reported ?? 0) + event.costUsd;
            if (meter.over) attempt.stop('over-budget');
          } else if (event.type === 'ended') {
            ended = event;
          }
        }
      })();
      let failure: string | null = null;
      try {
        await options.engine.prompt(handle, run.prompt, attempt.signal);
      } catch (error) {
        failure = error instanceof Error ? error.message : 'the message failed';
      }
      await options.engine.stop(handle, { force: attempt.signal.aborted }).catch(() => undefined);
      const settled = await Promise.race([
        events.then(() => true),
        new Promise<false>((resolve) =>
          setTimeout(() => {
            resolve(false);
          }, STOP_MS).unref(),
        ),
      ]);
      if (!settled) await options.engine.stop(handle, { force: true }).catch(() => undefined);
      const early = attempt.reason();
      if (early === 'over-budget' || early === 'timeout') return outcome(early, `stopped: ${early}`);
      const last = ended as Extract<EngineEvent, { type: 'ended' }> | null;
      if (failure !== null) {
        const why = last?.error ?? failure;
        return outcome('error', `OpenCode failed: ${why}`.slice(0, 300));
      }
      return outcome('done', 'the turn finished');
    },
  };
}
