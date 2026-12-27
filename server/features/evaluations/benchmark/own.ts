/**
 * The app as a benchmark harness: the code profile's own agent (`createRuntime`, the profile, the model family's
 * edit format and wording, the gate) over a Node tool host in the attempt's folder, one turn, mode `acceptEdits`
 * (edits allowed, commands asked). Every ask is answered "allow once" and COUNTED: it is a time a person would have
 * had to step in. The model is a port: the server's billed one, the CLI's direct one, or a recorded one in the proof.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import {
  createRuntime,
  inProcessToolHost,
  type AgentSession,
  type ContextSection,
  type HarnessOptions,
  type ModelPort,
  type RuntimePorts,
  type Turn,
} from '@cuckcode/agent-runtime';
import type { QualityArm, QualityHooks, QualitySwitchKey } from '@cuckcode/agent-runtime/quality';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  attachHostExtension,
  RUNNER_OUTPUT,
  type RunnerOutputPort,
  type StandardSchemaV1,
} from '@cuckcode/agent-runtime/tools';
import { catalogueOf, type Catalogue } from '@cuckcode/model-routing';
import { createNodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import { ephemeralSessions, systemClock } from '../../imports/analysis/sessions.ts';
import { armHooks, inertSwitches } from './arms.ts';
import { benchEnv } from './isolation.ts';
import { attemptSignal, Meter, type HarnessOutcome, type HarnessPort, type HarnessRun } from './harness.ts';

/** A turn's last words: its last model step's text, or null. */
const finalText = (turn: Turn): string | null => {
  const text = turn.steps.filter((step) => step.kind === 'model').at(-1)?.text ?? '';
  return text === '' ? null : text;
};

/** The pseudo project the benchmark's calls are filed under. */
export const BENCHMARK_PROJECT = 'benchmark';

const jsonSchemaOf = (schema: StandardSchemaV1): Readonly<Record<string, unknown>> => {
  try {
    return z.toJSONSchema(schema as unknown as z.ZodType);
  } catch {
    return { type: 'object' };
  }
};

/** A model port that tallies every call into `meter` and stops the attempt once its dollars are spent. */
function metered(model: ModelPort, meter: Meter, catalogue: Catalogue, stop: () => void): ModelPort {
  return {
    async *stream(request) {
      for await (const event of model.stream(request)) {
        if (event.type === 'done') {
          meter.addUsage(catalogue, event.modelId === 'unknown' ? (request.modelId ?? '') : event.modelId, event.usage);
          if (meter.over) stop();
        }
        yield event;
      }
    },
  };
}

export interface OwnHarnessOptions {
  readonly model: ModelPort;
  /** Prices (default: the shipped catalogue). */
  readonly catalogue?: Catalogue;
  /**
   * The quality bundle for a run's arm (default ./arms.ts › armHooks: the runtime's own bodies, none at all for the
   * baseline or no arm, which is the code as before round two).
   */
  readonly quality?: (arm: QualityArm | null) => QualityHooks | undefined;
  /**
   * The starting context's composed sections for an arm (the server's composer over the lanes' slots,
   * ./bench-quality.ts); absent or undefined for an arm: none, as before round two.
   */
  readonly sections?: (
    arm: QualityArm | null,
  ) => ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined;
  /**
   * The switches this host gives a real body (./arms.ts › carriedSwitches over the ports it was given). An arm that
   * turns on any other is refused: its stub would be measured as if it were the item. Default: none (the baseline).
   */
  readonly carried?: ReadonlySet<QualitySwitchKey>;
  /**
   * What a trial's runtime gets for an arm beyond the quality bundle: the verifier the done gate asks (a harness) and
   * the runner-output port (./bench-quality.ts › trialExtras); absent: neither, as before round two.
   */
  readonly extras?: (run: HarnessRun) => TrialExtras;
}

/** A trial runtime's harness and host extensions for its arm (none for the baseline). */
export interface TrialExtras {
  readonly harness?: HarnessOptions;
  readonly runnerOutput?: RunnerOutputPort;
}

/** A turn's tool inputs, one per line (the outside-path scan reads them). */
const transcriptOf = (turn: Turn): string =>
  turn.steps
    .flatMap((step) => (step.kind === 'tool' ? [`${step.call.name} ${JSON.stringify(step.call.input)}`] : []))
    .join('\n');

export function ownHarness(options: OwnHarnessOptions): HarnessPort {
  const catalogue = options.catalogue ?? catalogueOf();
  const carried = options.carried ?? new Set<QualitySwitchKey>();
  return {
    kind: 'app',
    // Commands go behind the run's sandbox (the tool host's gate prefix); the file tools never leave the root.
    confines: true,
    carriesArm: (arm) => inertSwitches(arm, carried).length === 0,
    async run(run: HarnessRun): Promise<HarnessOutcome> {
      const meter = new Meter(run.budget.usd);
      const attempt = attemptSignal(run);
      let interventions = 0;
      let finalWords: string | null = null;
      let steps = 0;
      let transcript = '';
      const outcome = (end: HarnessOutcome['end'], detail: string): HarnessOutcome => ({
        end,
        detail,
        costUsd: meter.costUsd,
        inputTokens: meter.inputTokens,
        outputTokens: meter.outputTokens,
        interventions,
        steps,
        transcript,
        ...(finalWords === null ? {} : { finalText: finalWords }),
      });
      const quality = (options.quality ?? armHooks)(run.arm ?? null);
      const sections = options.sections?.(run.arm ?? null);
      let host: Awaited<ReturnType<typeof createNodeToolHost>>;
      try {
        const extra = run.env ?? {};
        host = await createNodeToolHost({
          root: run.dir,
          git: false,
          pty: null,
          lsp: false,
          env: benchEnv(extra),
          envPassthrough: Object.keys(extra),
          // Every command (background ones too) runs behind the sandbox's `bwrap … --`, as a gate's command line does.
          enforce:
            run.sandbox === undefined || run.sandbox === null || run.sandbox.length === 0
              ? false
              : { gate: { prefix: run.sandbox } },
        });
      } catch (error) {
        return outcome('error', `no tool host: ${error instanceof Error ? error.message : 'unknown'}`);
      }
      try {
        const extras = options.extras?.(run) ?? {};
        const ports: RuntimePorts = {
          model: metered(options.model, meter, catalogue, () => {
            attempt.stop('over-budget');
          }),
          toolHost: inProcessToolHost(host),
          sessions: ephemeralSessions(randomUUID, systemClock),
          memory: null,
          reviewer: null,
          ledger: null,
          placement: null,
          git: null,
          checkpoints: null,
          clock: systemClock,
          newId: randomUUID,
        };
        if (extras.runnerOutput !== undefined) attachHostExtension(ports, RUNNER_OUTPUT, extras.runnerOutput);
        const runtime = createRuntime(ports, CODE_PROFILE, {
          jsonSchemaOf,
          modelFor: () => run.modelId,
          ...(quality === undefined ? {} : { quality }),
          ...(sections === undefined ? {} : { sections }),
          ...(extras.harness === undefined ? {} : { harness: extras.harness }),
        });
        const session = await runtime.createSession({
          projectId: BENCHMARK_PROJECT,
          title: `benchmark ${run.runId}`,
          mode: 'acceptEdits',
          ceiling: { max: 'acceptEdits', reason: 'keys' },
        });
        const turn = await runtime.runTurn(
          session.id,
          run.prompt,
          {
            emit: () => undefined,
            askPerson: () => {
              interventions += 1;
              return Promise.resolve('allow_once');
            },
          },
          attempt.signal,
        );
        steps = turn.steps.length;
        finalWords = finalText(turn);
        transcript = transcriptOf(turn);
        const early = attempt.reason();
        if (early === 'over-budget' || early === 'timeout') return outcome(early, `stopped: ${early}`);
        const why = turn.error === null ? '' : `: ${turn.error}`;
        if (turn.status === 'done') return outcome('done', `${String(turn.steps.length)} steps`);
        // `interrupted` is the turn's own limit (steps, the output limit, a gate that halted it): the agent's end,
        // judged as the bash loop's step limit is. `failed` (a vendor's refusal, a crash) and an unasked `stopped`
        // are the infrastructure's.
        if (turn.status === 'interrupted') return outcome('limit', `the turn stopped at its limit${why}`);
        return outcome('error', `the turn ended ${turn.status}${why}`);
      } catch (error) {
        const early = attempt.reason();
        if (early === 'over-budget' || early === 'timeout') return outcome(early, `stopped: ${early}`);
        return outcome('error', error instanceof Error ? error.message.slice(0, 300) : 'the turn failed');
      } finally {
        await host.dispose();
      }
    },
  };
}
