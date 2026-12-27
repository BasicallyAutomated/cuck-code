/**
 * verify-self-upgrade's one session: the scripted model and its tools (./self-upgrade-server.ts runs them).
 *
 * The model answers by how many tool results it has seen, so an engine started on a new version continues the same
 * turn from its journal: start_worker_job → write_note a → b → c → read_worker_job (the job started in step one,
 * by its worker session and process id, read back from offset 0 until it exits) → end.
 */
import type { ModelContent, ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import type { WorkerSession } from '../../../packages/tool-host/src/wire/index.ts';
import { JOB_LINES, JOB_STEP_S, NOTES } from './self-upgrade-plan.ts';

export interface WorkerJobs {
  /** The worker session with this id: reattached when the worker still holds it. */
  session(s: string): Promise<WorkerSession>;
  newSessionId(): string;
}

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const finish = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

function results(messages: readonly { readonly content: readonly ModelContent[] }[]): ModelContent[] {
  return messages.flatMap((message) => message.content).filter((part) => part.type === 'tool_result');
}

export const scriptedModel: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    const seen = results(request.messages);
    const n = seen.length;
    if (n === 0) {
      yield { type: 'tool_use', id: 'call-job', name: 'start_worker_job', input: {} };
      yield finish('tool_use');
    } else if (n <= NOTES.length) {
      yield { type: 'tool_use', id: `call-note-${String(n)}`, name: 'write_note', input: { path: NOTES[n - 1] } };
      yield finish('tool_use');
    } else if (n === NOTES.length + 1) {
      const first = seen[0];
      const job =
        first?.type === 'tool_result' && !first.isError
          ? (JSON.parse(first.content) as { s: string; procId: string })
          : null;
      yield { type: 'tool_use', id: 'call-read', name: 'read_worker_job', input: job ?? { s: '', procId: '' } };
      yield finish('tool_use');
    } else {
      yield { type: 'text.delta', text: `done after ${String(n)} results` };
      yield finish('end_turn');
    }
  },
};

const schema = <T>(test: (value: unknown) => value is T): StandardSchemaV1<T> => ({
  '~standard': {
    version: 1,
    vendor: 'self-upgrade',
    validate: (value: unknown) => (test(value) ? { value } : { issues: [{ message: 'bad input' }] }),
  },
});
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const pathInput = schema((v): v is { path: string } => isObject(v) && typeof v['path'] === 'string');
const jobInput = schema(
  (v): v is { s: string; procId: string } =>
    isObject(v) && typeof v['s'] === 'string' && typeof v['procId'] === 'string',
);
const noInput = schema((v): v is Record<string, never> => isObject(v));

export function upgradeTools(options: {
  readonly version: string;
  readonly writeMs: number;
  readonly effects: (line: string) => void;
  readonly jobs: WorkerJobs;
}): ReturnType<typeof defineToolSet> {
  const { version, writeMs, effects, jobs } = options;
  return defineToolSet('local', () => [
    defineTool({
      name: 'start_worker_job',
      description: 'Starts the long job on the worker; answers its session and process id.',
      input: noInput,
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: () => 'the worker job',
      async execute() {
        const s = jobs.newSessionId();
        const session = await jobs.session(s);
        const command = `for i in $(seq 1 ${String(JOB_LINES)}); do echo "line-$i"; sleep ${String(JOB_STEP_S)}; done`;
        const started = await session.call({ id: `spawn-${s}`, tool: 'proc.spawn', input: { command, label: 'job' } });
        if (!started.ok) return { ok: false, reason: 'failed', message: started.error.message };
        const procId = (started.output as { procId: string }).procId;
        effects(`job ${s} ${procId}`);
        return { ok: true, value: { s, procId } };
      },
    }),
    defineTool({
      name: 'write_note',
      description: 'Writes a note (slowly).',
      input: pathInput,
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      async execute(_context, input) {
        effects(`write ${input.path}`);
        await new Promise((resolve) => setTimeout(resolve, writeMs));
        return { ok: true, value: { wrote: input.path, version } };
      },
    }),
    defineTool({
      name: 'read_worker_job',
      description: "Reads the worker job's whole output from the first byte until it exits.",
      input: jobInput,
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) => input.procId,
      async execute(_context, input) {
        const session = await jobs.session(input.s);
        let offset = 0;
        let data = '';
        let dropped = 0;
        for (let i = 0; i < 600; i += 1) {
          const read = await session.call({
            id: `read-${input.procId}-${String(Date.now())}-${String(i)}`,
            tool: 'proc.read',
            input: { procId: input.procId, offset },
          });
          if (!read.ok) return { ok: false, reason: 'failed', message: `${read.error.code}: ${read.error.message}` };
          const out = read.output as {
            data: string;
            nextOffset: number;
            dropped: number;
            state: string;
            exitCode: number | null;
          };
          data += out.data;
          dropped += out.dropped;
          offset = out.nextOffset;
          if (out.state !== 'running') {
            const lines = data.split('\n').filter((line) => line !== '');
            effects(`read ${String(lines.length)} lines, dropped ${String(dropped)}, exit ${String(out.exitCode)}`);
            return { ok: true, value: { lines, dropped, exitCode: out.exitCode, version } };
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        return { ok: false, reason: 'failed', message: 'the job did not finish' };
      },
    }),
  ]);
}
