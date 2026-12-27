/**
 * The scaffold control (A5.43; docs/architecture/quality-program.md § The benchmark): a mini-SWE-agent-style loop on
 * the SAME model. No tools, no edit format, no memory: each reply holds exactly one bash command in a fenced block,
 * the command runs in the attempt's folder, and its output (clipped head and tail) is the next message. The loop ends
 * when the model prints the finish word, runs out of steps, budget or wall time. mini-SWE-agent passes over 70% of
 * SWE-bench Verified this way, so a harness is measured against THIS, not against nothing.
 */
import type { ModelMessage, ModelPort } from '@cuckcode/agent-runtime';
import { catalogueOf, type Catalogue } from '@cuckcode/model-routing';
import { attemptSignal, Meter, type HarnessOutcome, type HarnessPort, type HarnessRun } from './harness.ts';
import { isBaseline } from './arms.ts';
import { benchEnv, runShell } from './isolation.ts';
import { BENCHMARK_PROJECT } from './own.ts';

export const FINISH_WORD = 'COMPLETE_TASK_AND_SUBMIT';
const COMMAND_MS = 180_000;
const MAX_OUTPUT = 10_000;

export const BASH_SYSTEM = [
  'You are a software engineer working in a repository through a bash shell.',
  'Each reply contains your reasoning and EXACTLY ONE bash command in a ```bash fenced block. It runs in the',
  'repository root; its output comes back as the next message. There is no interactive input: use non-interactive',
  'commands. To edit files use sed, cat with a heredoc, or python3. Each command runs in a fresh shell (cd does not',
  `carry over). When the task is complete and checked, reply with a block that runs: echo ${FINISH_WORD}`,
].join(' ');

/** The one command of a reply (the first bash or sh fenced block), or null. */
export function commandOf(text: string): string | null {
  const match = /```(?:bash|sh|shell)?[ \t]*\n([\s\S]*?)```/.exec(text);
  const body = match?.[1]?.trim() ?? '';
  return body === '' ? null : body;
}

/** A command's output as the model sees it: exit code, then the head and tail when it is long. */
export function observation(code: number, stdout: string, stderr: string): string {
  const text = `${stdout}${stderr === '' ? '' : `\n[stderr]\n${stderr}`}`;
  const clipped =
    text.length <= MAX_OUTPUT
      ? text
      : `${text.slice(0, MAX_OUTPUT / 2)}\n… [${String(text.length - MAX_OUTPUT)} characters cut] …\n${text.slice(-MAX_OUTPUT / 2)}`;
  return `<returncode>${String(code)}</returncode>\n<output>\n${clipped}\n</output>`;
}

export interface BashHarnessOptions {
  readonly model: ModelPort;
  readonly catalogue?: Catalogue;
  /** Replies before it stops (default 100). */
  readonly maxSteps?: number;
}

export function bashHarness(options: BashHarnessOptions): HarnessPort {
  const catalogue = options.catalogue ?? catalogueOf();
  const maxSteps = options.maxSteps ?? 100;
  return {
    kind: 'bash-baseline',
    // Every command goes behind the run's sandbox; it has no quality items, so only the baseline is its arm.
    confines: true,
    carriesArm: isBaseline,
    async run(run: HarnessRun): Promise<HarnessOutcome> {
      const meter = new Meter(run.budget.usd);
      const attempt = attemptSignal(run);
      const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: run.prompt }] }];
      let steps = 0;
      let last = '';
      const commands: string[] = [];
      const outcome = (end: HarnessOutcome['end'], detail: string): HarnessOutcome => ({
        end,
        detail,
        costUsd: meter.costUsd,
        inputTokens: meter.inputTokens,
        outputTokens: meter.outputTokens,
        interventions: 0,
        steps,
        finalText: last,
        transcript: commands.join('\n'),
      });
      try {
        while (steps < maxSteps) {
          let text = '';
          for await (const event of options.model.stream({
            ledger: { kind: 'automationRun', projectId: BENCHMARK_PROJECT, runId: run.runId },
            tier: null,
            modelId: run.modelId,
            system: BASH_SYSTEM,
            messages,
            tools: [],
            signal: attempt.signal,
          })) {
            if (event.type === 'text.delta') text += event.text;
            if (event.type === 'done') {
              meter.addUsage(catalogue, run.modelId, event.usage);
              if (meter.over) attempt.stop('over-budget');
            }
          }
          steps += 1;
          last = text;
          const early = attempt.reason();
          if (early === 'over-budget' || early === 'timeout') return outcome(early, `stopped: ${early}`);
          messages.push({ role: 'assistant', content: [{ type: 'text', text }] });
          const command = commandOf(text);
          if (command === null) {
            messages.push({
              role: 'user',
              content: [{ type: 'text', text: 'Your reply had no ```bash block. Reply with exactly one command.' }],
            });
            continue;
          }
          if (command.includes(FINISH_WORD)) return outcome('done', `${String(steps)} steps`);
          commands.push(command);
          const out = await runShell(run.sandbox ?? [], command, {
            cwd: run.dir,
            env: benchEnv(run.env),
            timeoutMs: COMMAND_MS,
            signal: attempt.signal,
          });
          messages.push({
            role: 'user',
            content: [{ type: 'text', text: observation(out.code, out.stdout, out.stderr) }],
          });
        }
        // Out of steps: judged as it stands, as the app's step limit is (./own.ts).
        return outcome('limit', `stopped after ${String(maxSteps)} steps`);
      } catch (error) {
        const early = attempt.reason();
        if (early === 'over-budget' || early === 'timeout') return outcome(early, `stopped: ${early}`);
        return outcome('error', error instanceof Error ? error.message.slice(0, 300) : 'the loop failed');
      }
    },
  };
}
