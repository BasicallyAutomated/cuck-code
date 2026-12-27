/**
 * Code hosts and ports for the workflow runner's node tests: a pass in a CHILD process (`local-process`, which the
 * runner accepts only when a test says so), a pass in THIS process (`in-process`, the thing the runner must refuse),
 * and fake ports that record every step they run.
 */
import { spawn } from 'node:child_process';
import type { Tier } from '@cuckcode/model-routing';
import {
  DRIVER_SOURCE,
  memoryStepCache,
  type AgentNeed,
  type AskNeed,
  type VerifyNeed,
  type WorkflowCodeHost,
  type WorkflowEvent,
  type WorkflowPorts,
} from '@cuckcode/agent-runtime/workflows';

export function localProcessHost(): WorkflowCodeHost & { passes: number } {
  const host = {
    kind: 'local-process' as const,
    passes: 0,
    run(argv: readonly string[], signal: AbortSignal) {
      host.passes += 1;
      return new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve, reject) => {
        const [command, ...rest] = argv;
        if (command !== 'node') {
          reject(new Error(`unexpected command ${String(command)}`));
          return;
        }
        const child = spawn(process.execPath, rest, { signal, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.on('error', reject);
        child.on('close', (code) => {
          resolve({ stdout, stderr, exitCode: code ?? -1 });
        });
      });
    },
  };
  return host;
}

/** A pass in this very process: the driver and the script imported from data: URLs. */
export function inProcessHost(): WorkflowCodeHost {
  return {
    kind: 'in-process',
    async run(argv) {
      const payload = JSON.parse(Buffer.from(argv.slice(3).join(''), 'base64').toString('utf8')) as {
        driver: string;
        script: string;
        input: unknown;
      };
      const driverUrl = `data:text/javascript;base64,${Buffer.from(payload.driver).toString('base64')}`;
      const scriptUrl = `data:text/javascript;base64,${Buffer.from(payload.script).toString('base64')}`;
      const driver = (await import(driverUrl)) as {
        runPass(input: unknown, url: string, mode: string): Promise<unknown>;
      };
      const out = await driver.runPass(payload.input, scriptUrl, 'in-process');
      return { stdout: `\n\u0001wf:${JSON.stringify(out)}\n`, stderr: '', exitCode: 0 };
    },
  };
}

export interface Recorded {
  readonly agent: { key: string; tier: Tier; prompt: string }[];
  readonly verify: string[];
  readonly asked: string[];
  readonly waited: number[];
  readonly events: WorkflowEvent[];
}

export interface FakeOptions {
  /** The agent's answer for a prompt (default: `answer: <prompt>`). */
  readonly reply?: (need: AgentNeed) => string;
  /** A check's exit code (default 1: the check fails). */
  readonly exit?: (need: VerifyNeed) => number;
  /** A question's answer, or null while it waits. */
  readonly answer?: (need: AskNeed) => string | null;
}

export function fakePortsFor(
  code: WorkflowCodeHost,
  options: FakeOptions = {},
  cache = memoryStepCache(),
): { ports: WorkflowPorts; recorded: Recorded; cache: typeof cache } {
  const recorded: Recorded = { agent: [], verify: [], asked: [], waited: [], events: [] };
  const keyOf = (need: { path: readonly { id: string; round: number }[]; id: string }) =>
    [...need.path.map((segment) => `${segment.id}#${String(segment.round)}`), need.id].join('/');
  const ports: WorkflowPorts = {
    code,
    cache,
    agent: (need, tier) => {
      recorded.agent.push({ key: keyOf(need), tier, prompt: need.prompt });
      return Promise.resolve({
        text: options.reply?.(need) ?? `answer: ${need.prompt}`,
        tier,
        modelId: `fake-${tier}`,
      });
    },
    verify: (need) => {
      recorded.verify.push(keyOf(need));
      const exitCode = options.exit?.(need) ?? 1;
      return Promise.resolve({ ok: exitCode === 0, exitCode, output: '' });
    },
    ask: (need) => {
      recorded.asked.push(keyOf(need));
      const answer = options.answer?.(need) ?? null;
      return Promise.resolve(answer === null ? null : { answer });
    },
    wait: (ms) => {
      recorded.waited.push(ms);
      return Promise.resolve();
    },
    onEvent: (event) => recorded.events.push(event),
  };
  return { ports, recorded, cache };
}

/** The driver with its repeat-until max guard removed (the loop runs until its condition, however long). */
export const DRIVER_WITHOUT_MAX = DRIVER_SOURCE.replace('for (; round < max; round += 1) {', 'for (; ; round += 1) {');

export const signal = new AbortController().signal;
