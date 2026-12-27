/**
 * One engine process for the A2b.17 proof (./guard-proof.ts), on the disposable target only:
 *
 *   node guard-child.mjs vm <dir>     an agent boots a "VM" (a stand-in larger than the engine's cap) and a dev
 *                                     server with run_command background; the engine reports where each landed
 *   node guard-child.mjs pile <dir>   GUARD_AGENTS agents, each holding GUARD_AGENT_MIB for GUARD_HOLD_MS, all at once
 *
 * Mutants (the proof's negative controls): GUARD_LONG_LIVED=off starts background processes in the engine's own
 * group; GUARD_ADMISSION=blind gives admission a reading with no use and no pressure (admission ignoring pressure).
 * The engine writes `<dir>/result.json` at the end (if it lives that long).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createRuntime,
  inProcessToolHost,
  type AgentSession,
  type ModelEvent,
  type ModelPort,
  type Turn,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { fakePorts } from '@cuckcode/agent-runtime/testing';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import { createNodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import { createMemoryGuard, readGroupUsage, type MemorySample } from '../../../core/memory-guard/index.ts';
import { startEngine } from '../engine.ts';

const [scenario = 'vm', dir = '.'] = process.argv.slice(2);
const env = process.env;
const MIB = 1024 ** 2;
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const finish = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const gc = (): void => (globalThis as { gc?: () => void }).gc?.();

const VM_MIB = Number(env['GUARD_VM_MIB'] ?? '2560');
const PORT = Number(env['GUARD_PORT'] ?? '18450');
/** The "VM": allocates VM_MIB a chunk at a time (every page touched), says where it runs, then idles. */
const VM = `node -e "const b=[];for(let i=0;i<${String(VM_MIB / 64)};i++)b.push(Buffer.alloc(64*1024*1024,1));console.log('booted',b.length*64,'cgroup='+require('fs').readFileSync('/proc/self/cgroup','utf8').trim());setInterval(()=>b.length,1e3)"`;
const DEV = `node -e "require('http').createServer((q,s)=>s.end('dev ok')).listen(${String(PORT)},()=>console.log('listening','cgroup='+require('fs').readFileSync('/proc/self/cgroup','utf8').trim()))"`;

const results = (request: Parameters<ModelPort['stream']>[0]) =>
  request.messages.flatMap((message) => message.content).filter((part) => part.type === 'tool_result').length;

const vmModel: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    const seen = results(request);
    if (seen === 0) {
      yield { type: 'tool_use', id: 'vm', name: 'run_command', input: { command: VM, background: true, label: 'vm' } };
      yield finish('tool_use');
    } else if (seen === 1) {
      yield {
        type: 'tool_use',
        id: 'dev',
        name: 'run_command',
        input: { command: DEV, background: true, label: 'dev' },
      };
      yield finish('tool_use');
    } else {
      yield { type: 'text.delta', text: 'started both' };
      yield finish('end_turn');
    }
  },
};

const pileModel: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    if (results(request) === 0) {
      yield { type: 'tool_use', id: 'work', name: 'hold_memory', input: {} };
      yield finish('tool_use');
    } else {
      yield { type: 'text.delta', text: 'done' };
      yield finish('end_turn');
    }
  },
};

const empty: StandardSchemaV1<Record<string, never>> = {
  '~standard': { version: 1, vendor: 'guard-child', validate: () => ({ value: {} }) },
};
const AGENT_MIB = Number(env['GUARD_AGENT_MIB'] ?? '150');
const HOLD_MS = Number(env['GUARD_HOLD_MS'] ?? '8000');
const holdTools = defineToolSet('guard', () => [
  defineTool({
    name: 'hold_memory',
    description: 'Holds memory for a while (an agent at work).',
    input: empty,
    inputJsonSchema: { type: 'object' },
    readOnly: true,
    effect: 'memory',
    tier: 1,
    target: () => 'memory',
    async execute() {
      const held: Buffer[] = [];
      for (let i = 0; i < AGENT_MIB / 16; i += 1) held.push(Buffer.alloc(16 * MIB, 1));
      await sleep(HOLD_MS);
      return { ok: true, value: { held: held.length * 16 } };
    },
  }),
]);

const blind = env['GUARD_ADMISSION'] === 'blind';
const guard = await createMemoryGuard({
  warn: (message) => process.stderr.write(`engine: ${message}\n`),
  ...(blind
    ? {
        sample: (): Promise<MemorySample> =>
          Promise.resolve({ capBytes: null, usedBytes: 0, machine: null, groupPressure: null, machinePressure: null }),
      }
    : {}),
});
const ownDir = guard.group.cappedDir ?? guard.group.ownDir;
const host = await createNodeToolHost({
  root: dir,
  git: false,
  env,
  permissions: { mode: 'bypass', allowBypass: true },
  ...(env['GUARD_LONG_LIVED'] === 'off' ? { enforce: { longLived: false } } : {}),
});
const waits: string[] = [];
const clock = { now: () => Date.now(), sleep: (ms: number) => sleep(ms) };
const engine = startEngine({
  journalPath: join(dir, 'journal.db'),
  runtime: (journal) =>
    createRuntime(
      fakePorts({ model: scenario === 'vm' ? vmModel : pileModel, toolHost: inProcessToolHost(host), clock }),
      CODE_PROFILE,
      { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [holdTools], journal },
    ),
  ioFor: () => io,
  guard,
  admission: {
    onWait: (_sessionId, queued) => {
      if (queued.reason !== null) waits.push(queued.reason.kind);
    },
  },
});
const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') };
const newSession = (title: string): Promise<AgentSession> =>
  engine.runtime.createSession({
    projectId: 'p',
    title,
    mode: 'acceptEdits',
    ceiling: { max: 'acceptEdits', reason: 'keys' },
  });

const result: Record<string, unknown> = { scenario, group: guard.group, warning: guard.status().warning };
const save = (): void => {
  writeFileSync(join(dir, 'result.json'), JSON.stringify(result, null, 2));
};
save();

if (scenario === 'vm') {
  const session = await newSession('vm');
  const turn = await engine.runtime.runTurn(
    session.id,
    'boot the vm and the dev server',
    io,
    new AbortController().signal,
  );
  result['turn'] = turn.status;
  const read = async (procId: string): Promise<{ data: string; state: string }> => {
    const answer = await host.call({ id: `r-${procId}-${String(Date.now())}`, tool: 'proc.read', input: { procId } });
    return answer.ok ? (answer.output as { data: string; state: string }) : { data: '', state: 'unknown' };
  };
  const ids = turn.steps
    .flatMap((step) => (step.kind === 'tool' && step.outcome.ok ? [step.outcome.value] : []))
    .map((value) => (value as { processId?: string }).processId)
    .filter((id): id is string => typeof id === 'string');
  const [vmId = '', devId = ''] = ids;
  const end = Date.now() + 90_000;
  let vm = await read(vmId);
  let dev = await read(devId);
  while (Date.now() < end && !vm.data.includes('booted') && vm.state === 'running') {
    await sleep(500);
    vm = await read(vmId);
  }
  while (Date.now() < end && !dev.data.includes('listening')) {
    await sleep(250);
    dev = await read(devId);
  }
  result['vm'] = vm;
  result['dev'] = dev;
  try {
    result['devAnswer'] = await (await fetch(`http://127.0.0.1:${String(PORT)}/`)).text();
  } catch (error) {
    result['devAnswer'] = `unreachable: ${String(error)}`;
  }
  await sleep(1500);
  result['engineUsage'] = ownDir === null ? null : await readGroupUsage(ownDir);
  const vmGroup = /cgroup=0::(\S+)/.exec(vm.data)?.[1] ?? null;
  result['vmGroup'] = vmGroup;
  result['vmUsage'] = vmGroup === null ? null : await readGroupUsage(join('/sys/fs/cgroup', vmGroup));
  result['devGroup'] = /cgroup=0::(\S+)/.exec(dev.data)?.[1] ?? null;
  for (const procId of ids) await host.call({ id: `k-${procId}`, tool: 'proc.kill', input: { procId } });
} else {
  const count = Number(env['GUARD_AGENTS'] ?? '14');
  const sessions = await Promise.all(Array.from({ length: count }, (_, index) => newSession(`agent ${String(index)}`)));
  let peakRunning = 0;
  const watch = setInterval(() => {
    peakRunning = Math.max(peakRunning, engine.memory()?.admission.running ?? 0);
  }, 100);
  const turns: Turn[] = await Promise.all(
    sessions.map(async (session) => {
      const turn = await engine.runtime.runTurn(session.id, 'work', io, new AbortController().signal);
      gc();
      return turn;
    }),
  );
  clearInterval(watch);
  result['turns'] = turns.map((turn) => turn.status);
  result['waits'] = waits.length;
  result['waitKinds'] = [...new Set(waits)];
  result['peakRunning'] = peakRunning;
  result['engineUsage'] = ownDir === null ? null : await readGroupUsage(ownDir);
}
result['memory'] = engine.memory()?.admission ?? null;
result['alive'] = true;
save();
await engine.stop();
process.exit(0);
