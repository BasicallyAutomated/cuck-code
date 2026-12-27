/**
 * Parent by request, against REAL models (A5.62): a strong model parents a cheap one on a small seeded repository task,
 * and a hidden check (never in the repository, never shown to either model) decides whether the work is right. Two
 * arms on fresh copies of the same repository and the same task:
 *
 *   - `parent+worker`: the person's words are "Have qwen 3.8 do this, and check its work: <task>". Nothing else tells
 *     the parent how to direct a worker: the built-in skill's trigger and pointer must;
 *   - `parent-alone`: the same task, no worker (the measured cost of the parent doing it alone).
 *
 * The app's own pieces run it: `createRuntime` with the code profile over a Node tool host in the repository, the
 * crew (`createCrew`) with `subagentToolSet(…, workers)`, the spend meter, and the model port over the server's
 * provider adapters (the benchmark's `directModelPort`). REAL, billed calls: every call is logged with its tokens and
 * cost, and both a per-arm call cap and a dollar cap stop a run.
 *
 *   node server/features/evaluations/parent-by-request/real-run.ts --real-model --key-file <fireworks key> [--report <json>]
 *     [--parent fireworks/kimi-k3] [--worker-words "qwen 3.8"] [--arms both|worker|alone]
 *
 * DEV ONLY, and said so: it calls the vendor straight through the provider adapters with a key from a file, so it
 * bypasses the app's engine pools, model gate, spend tripwire and AI ledger (its own caps stand in: a per-arm call cap,
 * a dollar cap checked on the projected cost of the next call, and a stop on any unpriced call). The root runs in
 * `bypass` on a host without enforcement, so model-written commands run unconfined in a fresh temporary repository:
 * run it only under a capped scope (`heavy`), never against a real checkout. It is a CLI entry point (it parses its
 * arguments and exits at import); nothing imports it.
 *
 * Harness limits, said: one tool host serves the parent and its workers, so a lane is a branch in the one tree (a
 * worker's lane checks out its branch there; workers run one at a time). `message_subagent` answers whatever the crew
 * supports on this branch. Exit status: 0 the run finished (whatever the hidden check said, it is reported), 1 a
 * call failed or a cap stopped it, 64 bad arguments.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import { createRuntime, inProcessToolHost, type ModelPort } from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  cataloguePrice,
  createCrew,
  createSpendMeter,
  sessionOfContext,
  subagentToolSet,
  withParentDecides,
  type Crew,
  type WorkerTools,
} from '@cuckcode/agent-runtime/subagents';
import type { StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import { catalogueOf, type CatalogueEntry } from '@cuckcode/model-routing';
import { createNodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import { ephemeralSessions, systemClock } from '../../imports/analysis/sessions.ts';
import type { GitPort, RuntimePorts } from '../../../../packages/agent-runtime/src/ports.ts';
import { directModelPort } from '../benchmark/direct-model.ts';
import { Secret } from '../../../core/secrets/secret.ts';
import { HIDDEN_CHECK, SEED, TASK } from './task.ts';

const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const at = args.indexOf(name);
  return at < 0 ? null : (args[at + 1] ?? null);
};
const keyFile = flag('--key-file');
if (!args.includes('--real-model') || keyFile === null) {
  process.stderr.write('needs --real-model --key-file <fireworks key>: every call is billed\n');
  process.exit(64);
}
const key = new Secret(readFileSync(keyFile, 'utf8').trim());
const parentId = flag('--parent') ?? 'fireworks/kimi-k3';
const workerWords = flag('--worker-words') ?? 'qwen 3.8';
const arms = flag('--arms') ?? 'both';
const MAX_CALLS = 50;
const MAX_USD = 2;

/** Fireworks serverless list prices (USD per million tokens, input/output), read from fireworks.ai/pricing 2026-11-23. */
const entry = (id: string, vendorModel: string, name: string, tier: CatalogueEntry['tier'], p: [number, number]) =>
  ({
    id,
    vendor: 'fireworks',
    vendorModel,
    displayName: name,
    tier,
    tierSource: 'manual',
    capabilities: ['tools'],
    contextTokens: 200_000,
    maxOutputTokens: 16_384,
    price: {
      currency: 'USD',
      inputPerMTok: p[0],
      outputPerMTok: p[1],
      cacheReadPerMTok: null,
      cacheWritePerMTok: null,
      effectiveFrom: '2026-11-23',
    },
  }) satisfies CatalogueEntry;
const ENTRIES: readonly CatalogueEntry[] = [
  entry('fireworks/qwen3p8-max', 'accounts/fireworks/models/qwen3p8-max', 'Qwen 3.8 Max', 'standard', [2, 6]),
  entry(
    'fireworks/deepseek-v4p1-flash',
    'accounts/fireworks/models/deepseek-v4p1-flash',
    'DeepSeek V4.1 Flash',
    'fast',
    [0.3, 1.2],
  ),
  entry('fireworks/glm-5p3', 'accounts/fireworks/models/glm-5p3', 'GLM 5.3', 'standard', [1.4, 4.4]),
  entry('fireworks/kimi-k3', 'accounts/fireworks/models/kimi-k3', 'Kimi K3', 'strong', [3, 15]),
];
const catalogue = catalogueOf(ENTRIES);
const price = cataloguePrice(catalogue);

/** Forgiving words → model: letters and digits only ("qwen 3.8" ~ "qwen3p8max"), the first prefix match. */
const squash = (text: string): string =>
  text
    .toLowerCase()
    .replace(/p(?=\d)/g, '')
    .replace(/[^a-z0-9]/g, '');
const resolver: WorkerTools = {
  resolve: (asked) => {
    const want = squash(asked);
    const found = ENTRIES.find(
      (e) => squash(e.id.split('/')[1] ?? '').startsWith(want) || squash(e.displayName).startsWith(want),
    );
    if (found !== undefined)
      return Promise.resolve({
        ok: true,
        exact: found.id === asked,
        model: { modelId: found.id, displayName: found.displayName, tier: found.tier, asked, effort: null },
      });
    const near = ENTRIES.map((e) => ({ modelId: e.id, displayName: e.displayName, tier: e.tier }));
    return Promise.resolve({ ok: false, reason: 'unknown', near });
  },
};

const jsonSchemaOf = (schema: StandardSchemaV1): Readonly<Record<string, unknown>> => {
  try {
    return z.toJSONSchema(schema as unknown as z.ZodType);
  } catch {
    return { type: 'object' };
  }
};
const git = (dir: string, ...rest: string[]): string =>
  execFileSync('git', ['-C', dir, ...rest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function seedRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'parent-by-request-'));
  for (const [path, text] of Object.entries(SEED)) {
    execFileSync('mkdir', ['-p', join(dir, path, '..')]);
    writeFileSync(join(dir, path), text);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, '-c', 'user.email=seed@example.invalid', '-c', 'user.name=seed', 'add', '.');
  git(dir, '-c', 'user.email=seed@example.invalid', '-c', 'user.name=seed', 'commit', '-qm', 'seed');
  return dir;
}

/** A lane is a branch checked out in the one tree (the harness's one tool host; see the header). */
function oneTreeGit(dir: string): GitPort {
  return {
    addWorktree: ({ branch, base }) => {
      git(dir, 'checkout', '-q', '-B', branch, base);
      return Promise.resolve({ path: dir, branch, head: git(dir, 'rev-parse', 'HEAD').trim() });
    },
    removeWorktree: () => Promise.resolve(),
    listWorktrees: () => Promise.resolve([]),
    commit: ({ message }) => {
      git(dir, 'add', '-A');
      git(dir, '-c', 'user.email=agent@example.invalid', '-c', 'user.name=agent', 'commit', '-qm', message);
      return Promise.resolve({ sha: git(dir, 'rev-parse', 'HEAD').trim() });
    },
    aheadBehind: () => Promise.resolve({ ahead: 0, behind: 0 }),
  };
}

interface CallLine {
  readonly arm: string;
  readonly who: string;
  readonly modelId: string;
  readonly input: number;
  readonly output: number;
  readonly usd: number | null;
  /** The tool calls the reply made (name and the start of its input). */
  readonly tools: readonly string[];
}

async function runArm(arm: 'parent+worker' | 'parent-alone', calls: CallLine[]) {
  const dir = seedRepo();
  const clock = systemClock;
  const sessions = ephemeralSessions(randomUUID, clock);
  const meter = createSpendMeter({ price });
  const direct = directModelPort(catalogue, () => key);
  let crew: Crew | null = null;
  let rootId = '';
  const logged: ModelPort = {
    async *stream(request) {
      const armCalls = calls.filter((c) => c.arm === arm);
      if (armCalls.length >= MAX_CALLS) throw new Error(`call cap ${String(MAX_CALLS)}`);
      // An unpriced call would make the dollar cap a guess: stop rather than spend past it unseen.
      if (armCalls.some((c) => c.usd === null)) throw new Error('dollar cap: a call had no known price');
      const spent = armCalls.reduce((s, c) => s + (c.usd ?? 0), 0);
      // Projected: the next call may cost as much as the dearest so far, so stop before it could cross the cap.
      const dearest = armCalls.reduce((m, c) => Math.max(m, c.usd ?? 0), 0);
      if (spent + dearest >= MAX_USD) throw new Error(`dollar cap $${String(MAX_USD)} (projected)`);
      const used: string[] = [];
      for await (const event of direct.stream(request)) {
        if (event.type === 'tool_use') used.push(`${event.name} ${JSON.stringify(event.input).slice(0, 140)}`);
        if (event.type === 'done') {
          const who = sessionOfContext(request.ledger) === rootId ? 'parent' : 'worker';
          const line: CallLine = {
            arm,
            who,
            modelId: event.modelId,
            input: event.usage.inputTokens,
            output: event.usage.outputTokens,
            usd: price(event.modelId, event.usage),
            tools: used,
          };
          calls.push(line);
          process.stdout.write(
            `  ${arm} ${who} ${line.modelId}: in ${String(line.input)} out ${String(line.output)} $${(line.usd ?? 0).toFixed(4)} ${used.join(' ; ').slice(0, 200)}\n`,
          );
        }
        yield event;
      }
    },
  };
  const host = await createNodeToolHost({ root: dir, enforce: false, lsp: false });
  const gitPort = oneTreeGit(dir);
  const ports: RuntimePorts = {
    model: meter.wrap(logged),
    toolHost: inProcessToolHost(host),
    sessions,
    memory: null,
    reviewer: null,
    ledger: null,
    placement: null,
    git: gitPort,
    checkpoints: null,
    clock,
    newId: randomUUID,
  };
  const runtime = createRuntime(ports, CODE_PROFILE, {
    jsonSchemaOf,
    ...withParentDecides({ tier: () => null, modelChoice: () => ({ modelId: parentId, effort: null }) }),
    extraToolSets:
      arm === 'parent+worker' ? [subagentToolSet((id) => (crew?.has(id) === true ? crew : null), null, resolver)] : [],
  });
  const root = await runtime.createSession({
    projectId: 'parent-by-request',
    title: arm,
    mode: 'bypass',
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  rootId = root.id;
  crew = createCrew({
    runtime,
    sessions,
    meter,
    clock,
    git: gitPort,
    root,
    limit: 1,
    askPerson: () => Promise.resolve('allow_once'),
  });
  const prompt = arm === 'parent+worker' ? `Have ${workerWords} do this, and check its work: ${TASK}` : TASK;
  const io = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
  let error: string | null;
  let final = '';
  try {
    const turn = await runtime.runTurn(root.id, prompt, io, AbortSignal.timeout(20 * 60_000));
    error = turn.error;
    const last = [...turn.steps].reverse().find((step) => step.kind === 'model');
    final = last?.kind === 'model' ? last.text : '';
  } catch (caught) {
    error = caught instanceof Error ? caught.message : 'the turn failed';
  } finally {
    await host.dispose();
  }
  // The hidden check, on the tree as the parent left it (whatever branch it is on).
  const checkFile = join(dir, 'test', 'hidden.check.test.js');
  writeFileSync(checkFile, HIDDEN_CHECK);
  let hidden = 'pass';
  try {
    execFileSync('node', ['--test', checkFile], { cwd: dir, stdio: 'pipe', timeout: 60_000 });
  } catch (caught) {
    hidden = `FAIL: ${String((caught as { stdout?: Buffer }).stdout ?? '')
      .split('\n')
      .filter((l) => /not ok|Error|expected|actual/.test(l))
      .slice(0, 8)
      .join(' | ')}`;
  }
  const state = crew.snapshot();
  return {
    arm,
    dir,
    error,
    hidden,
    branch: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(),
    finalWords: final.slice(0, 4000),
    members: state.members.map((m) => ({
      title: m.title,
      model: m.worker?.modelId ?? m.modelId,
      asked: m.worker?.asked ?? null,
      rounds: m.rounds,
      escalation: m.escalation,
      status: m.status,
      costUsd: m.ownCostUsd,
      tokens: m.tokens,
    })),
    workerSpend: state.workerSpend,
    costUsd: calls.filter((c) => c.arm === arm).reduce((s, c) => s + (c.usd ?? 0), 0),
    parentUsd: calls.filter((c) => c.arm === arm && c.who === 'parent').reduce((s, c) => s + (c.usd ?? 0), 0),
    workerUsd: calls.filter((c) => c.arm === arm && c.who === 'worker').reduce((s, c) => s + (c.usd ?? 0), 0),
  };
}

const calls: CallLine[] = [];
const results = [];
if (arms !== 'alone') results.push(await runArm('parent+worker', calls));
if (arms !== 'worker') results.push(await runArm('parent-alone', calls));
const report = { parent: parentId, workerWords, at: new Date().toISOString(), results, calls };
const out = flag('--report');
if (out !== null) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
for (const result of results)
  process.stdout.write(
    `\n${result.arm}: hidden check ${result.hidden}; $${result.costUsd.toFixed(4)} (parent $${result.parentUsd.toFixed(4)}, workers $${result.workerUsd.toFixed(4)}); ${String(result.members.length)} workers; error ${result.error ?? 'none'}\n`,
  );
process.exit(results.some((result) => result.error !== null && /cap|failed/.test(result.error)) ? 1 : 0);
