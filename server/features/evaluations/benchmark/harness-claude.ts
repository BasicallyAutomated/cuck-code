/**
 * Claude Code as a benchmark harness (A5.43; docs/architecture/quality-program.md § The benchmark): the app's own
 * engine adapter (../../engines/claude-code.ts: the unmodified `claude` binary in the attempt's folder, the run's own
 * account folder, the permission gate over MCP) runs the prompt to the end of its turn. Every permission prompt is
 * answered "allow once" and COUNTED, as for the app and OpenCode. The turn ends at Claude Code's `result` (a `cost`
 * event); the run is then stopped.
 *
 * Arms: Claude Code reaches round two's items only through generated hooks (the CLAUDE lane, rank 7). Until a host
 * says it can carry an arm (`carriesArm`), any arm but the baseline is REFUSED: a run that silently measured the
 * baseline under another arm's name would be a wrong number, not a failed run.
 *
 * Dollars: priced from the catalogue by the tokens Claude Code reported, as every harness is; what it reported itself
 * is kept beside it. A subscription run has no dollar figure of its own.
 */
import type { EngineEvent, EngineHandle, Mode } from '@cuckcode/agent-runtime';
import type { QualityArm } from '@cuckcode/agent-runtime/quality';
import { catalogueOf, type Catalogue } from '@cuckcode/model-routing';
import type { ClaudeCodeEngine } from '../../engines/claude-code.ts';
import { EngineRefused } from '../../engines/sign-in.ts';
import { isBaseline } from './arms.ts';
import { attemptSignal, Meter, type HarnessOutcome, type HarnessPort, type HarnessRun } from './harness.ts';
import { BENCHMARK_PROJECT } from './own.ts';

const STOP_MS = 10_000;

export interface ClaudeHarnessOptions {
  readonly engine: Pick<ClaudeCodeEngine, 'probe' | 'start' | 'send' | 'answer' | 'stop'>;
  /** The account the run signs in with (a subscription's or an Anthropic key's). */
  readonly accountId: string;
  readonly catalogue?: Catalogue;
  /** The model Claude Code is asked for (default: the catalogue's vendor model of the run's model). */
  readonly modelOf?: (modelId: string) => string | null;
  readonly mode?: Mode;
  /** Whether this host carries `arm` into the run (the CLAUDE lane's hooks). Default: only the baseline. */
  readonly carriesArm?: (arm: QualityArm) => boolean;
}

export function claudeHarness(options: ClaudeHarnessOptions): HarnessPort & {
  readonly lastReportedUsd: () => number | null;
} {
  const catalogue = options.catalogue ?? catalogueOf();
  const carries = options.carriesArm ?? isBaseline;
  let reported: number | null = null;
  return {
    kind: 'claude-code',
    // The binary runs its own tools on this machine: it cannot be put behind the run's sandbox (`confines` unset).
    carriesArm: carries,
    lastReportedUsd: () => reported,
    async run(run: HarnessRun): Promise<HarnessOutcome> {
      const meter = new Meter(run.budget.usd);
      const attempt = attemptSignal(run);
      let interventions = 0;
      let text = '';
      let steps = 0;
      reported = null;
      const outcome = (end: HarnessOutcome['end'], detail: string): HarnessOutcome => ({
        end,
        detail,
        costUsd: meter.costUsd,
        inputTokens: meter.inputTokens,
        outputTokens: meter.outputTokens,
        interventions,
        steps,
        finalText: text,
      });
      const arm = run.arm ?? null;
      if (arm !== null && !carries(arm))
        return outcome('error', `Claude Code cannot carry the arm ${arm.name} on this host (it has no quality hooks)`);
      const installed = await options.engine.probe(run.dir, attempt.signal).catch(() => null);
      if (installed === null) return outcome('error', 'Claude Code is not installed where the attempt runs');
      let handle: EngineHandle;
      try {
        handle = await options.engine.start(
          {
            engine: 'claude-code',
            sessionId: `benchmark-${run.runId}`,
            root: run.dir,
            mode: options.mode ?? 'acceptEdits',
            accountId: options.accountId,
            modelId: (options.modelOf ?? ((id) => catalogue.get(id)?.vendorModel ?? null))(run.modelId),
            ledger: { kind: 'automationRun', projectId: BENCHMARK_PROJECT, runId: run.runId },
            resumeId: null,
          },
          attempt.signal,
        );
      } catch (error) {
        const why = error instanceof EngineRefused ? error.reason : error instanceof Error ? error.message : 'unknown';
        return outcome('error', `Claude Code did not start: ${why}`.slice(0, 300));
      }
      let ended: Extract<EngineEvent, { type: 'ended' }> | null = null;
      let finishTurn: () => void = () => undefined;
      const turnOver = new Promise<void>((resolve) => {
        finishTurn = resolve;
      });
      const events = (async () => {
        for await (const event of handle.events) {
          if (event.type === 'permission') {
            interventions += 1;
            await options.engine.answer(handle, event.requestId, 'allow_once').catch(() => undefined);
          } else if (event.type === 'text.delta') {
            text += event.text;
          } else if (event.type === 'tool') {
            steps += 1;
          } else if (event.type === 'cost') {
            meter.addUsage(catalogue, run.modelId, {
              inputTokens: event.inputTokens ?? 0,
              outputTokens: event.outputTokens ?? 0,
            });
            if (event.costUsd !== null) reported = (reported ?? 0) + event.costUsd;
            if (meter.over) attempt.stop('over-budget');
            finishTurn();
          } else if (event.type === 'ended') {
            ended = event;
            finishTurn();
          }
        }
        finishTurn();
      })();
      let failure: string | null = null;
      try {
        await options.engine.send(handle, run.prompt);
        await Promise.race([
          turnOver,
          new Promise<void>((resolve) => {
            attempt.signal.addEventListener(
              'abort',
              () => {
                resolve();
              },
              { once: true },
            );
          }),
        ]);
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
      if (failure !== null || last?.reason === 'failed')
        return outcome('error', `Claude Code failed: ${last?.error ?? failure ?? 'unknown'}`.slice(0, 300));
      return outcome('done', 'the turn finished');
    },
  };
}
