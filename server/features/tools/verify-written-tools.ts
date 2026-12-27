/**
 * verify-written-tools (A2.9): a tool the agent writes for itself runs in the project's sandbox through the
 * REAL runner (this machine's Docker, the coding image), never in the hub's process. The stack of
 * ../code/real-stack.ts; the code profile's runtime with the server's own written-tool registry (./session.ts) over the
 * code workspace's tool host (`defaultHosting(...).toolHost`: files on the hub, commands in the sandbox); a scripted
 * model. Checks, each printed PASS/FAIL:
 *
 *  1. `write_tool` saves the script under <APP_FOLDER>/tools/ in the project and registers it; the next model call offers it.
 *  2. Running it executes INSIDE the sandbox: the script reports the container's /etc/hostname (not this machine's), a
 *     container labelled with the project is running, and the marker file it touched in /tmp is NOT on this machine.
 *  3. A later turn (a new runtime, as the server builds per turn) still offers and runs it.
 *  4. Negative control: the same registry over an in-process tool host on a hub folder refuses `write_tool` (not a
 *     sandbox host): no script is saved and nothing runs.
 *  5. MUTANT: a gate that says yes to every host runs the script in the hub's own process: the marker lands on this
 *     machine and the hostname is this machine's, which check 2's test catches.
 *
 *   node server/features/tools/verify-written-tools.ts   (or scripts/verify/written-tools.ts)
 *
 * Needs Docker and the cc-sandbox-node:24 image (docker build -t cc-sandbox-node:24 server/features/code/sandbox).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createRuntime,
  inProcessToolHost,
  type AgentRuntime,
  type ModelEvent,
  type ModelRequest,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { createWrittenTools } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, manualClock, memorySessionStore, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { startCodeStack } from '../code/real-stack.ts';
import { defaultHosting } from '../sessions/hosting.ts';
import { writtenToolsOf } from './session.ts';

const results: { readonly name: string; readonly ok: boolean; readonly detail: string }[] = [];
function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}\n`);
}

const call = (id: string, name: string, input: unknown): ModelEvent => ({ type: 'tool_use', id, name, input });
const say = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn')];

/** The script: reads its JSON input, touches /tmp/<mark>, answers with where it ran. */
const SCRIPT = [
  'input=$(cat)',
  'mark=$(printf %s "$input" | sed -E \'s/.*"mark":"([a-z0-9-]+)".*/\\1/\')',
  'touch "/tmp/$mark"',
  'printf \'{"host":"%s","mark":"%s"}\' "$(uname -n)" "$mark"',
].join('\n');

const WRITE = {
  name: 'where_am_i',
  description: 'Says which machine it runs on and leaves a marker file in /tmp named by `mark`.',
  language: 'sh',
  script: SCRIPT,
  input_schema: { type: 'object', properties: { mark: { type: 'string' } }, required: ['mark'] },
};

/** The text of the tool results the model was handed on its last call. */
function lastResults(requests: readonly ModelRequest[]): string {
  const last = requests.at(-1);
  return JSON.stringify(
    last?.messages.flatMap((message) => message.content).filter((part) => part.type === 'tool_result') ?? [],
  );
}

/** The `{"host":"…","mark":"<mark>"}` answer for `mark` in the results text (the history holds earlier ones), or null. */
function ranOn(text: string, mark: string): { host: string; mark: string } | null {
  const pattern = /\\?"host\\?":\\?"([^"\\]*)\\?",\\?"mark\\?":\\?"([^"\\]*)/g;
  for (const match of text.matchAll(pattern)) if (match[2] === mark) return { host: match[1] ?? '', mark: match[2] };
  return null;
}

/** One store for every runtime here, as the server's database is for its per-turn runtimes. */
const sessions = memorySessionStore(randomUUID, manualClock());

function runtimeOver(
  host: ToolHostPort,
  replies: Parameters<typeof scriptedModel>[0],
  written: Pick<ReturnType<typeof createWrittenTools>, 'toolset' | 'sessionTools'>,
): { runtime: AgentRuntime; model: ReturnType<typeof scriptedModel> } {
  const model = scriptedModel(replies);
  const runtime = createRuntime(fakePorts({ model, toolHost: host, sessions, newId: randomUUID }), CODE_PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [written.toolset],
    sessionTools: written.sessionTools,
  });
  return { runtime, model };
}

const io = {
  emit: () => undefined,
  askPerson: () => Promise.resolve('allow_once' as const),
};
const signal = new AbortController().signal;

const stack = await startCodeStack({});
const hubFolder = mkdtempSync(join(tmpdir(), 'written-hub-'));
try {
  const services = stack.server.built.services;
  const savedPath = `${services.config.APP_FOLDER}/tools/where_am_i.sh`;
  const principal = await stack.principal();
  const hosting = defaultHosting(services);
  const handle = await hosting.toolHost(principal, stack.project.id, randomUUID());
  const sandboxHost = inProcessToolHost(handle.host);
  const written = writtenToolsOf(services);
  const mark1 = `cc-written-${randomUUID()}`;
  const mark2 = `cc-written-${randomUUID()}`;
  try {
    // 1 + 2: write it, then run it.
    const first = runtimeOver(
      sandboxHost,
      [
        [call('w1', 'write_tool', WRITE), done('tool_use')],
        (request) =>
          request.tools.some((tool) => tool.name === 'where_am_i')
            ? [call('r1', 'where_am_i', { mark: mark1 }), done('tool_use')]
            : say('the tool was not offered'),
        say('done'),
      ],
      written,
    );
    written.setReserved(first.runtime.catalogue.tools.map((tool) => tool.name));
    const session = await first.runtime.createSession({
      projectId: stack.project.id,
      title: 'written',
      mode: 'acceptEdits',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    const turn = await first.runtime.runTurn(session.id, 'write a tool and use it', io, signal);
    const saved = await sandboxHost.call({ tool: 'fs.read', input: { path: savedPath } }, { signal });
    check(
      'write_tool saves the script in the project and the next model call offers it',
      saved.ok &&
        saved.output.content === SCRIPT &&
        (first.model.requests[1]?.tools.some((tool) => tool.name === 'where_am_i') ?? false),
      `turn ${turn.status}, saved ${String(saved.ok)}`,
    );
    const ran = ranOn(lastResults(first.model.requests), mark1);
    const containers = execFileSync('docker', ['ps', '-q', '--filter', `label=cc.project=${stack.project.id}`], {
      encoding: 'utf8',
    })
      .split('\n')
      .filter((line) => line !== '');
    const inSandbox = (r: { host: string; mark: string } | null, mark: string): boolean =>
      r !== null && r.mark === mark && r.host !== '' && r.host !== hostname() && !existsSync(join('/tmp', mark));
    check(
      'running it executes inside the sandbox (container hostname, marker not on this machine)',
      inSandbox(ran, mark1) && containers.length > 0,
      `ran on ${JSON.stringify(ran)}, this machine ${hostname()}, containers ${String(containers.length)}`,
    );

    // 3: a later turn, a new runtime, the same registry.
    const second = runtimeOver(
      sandboxHost,
      [
        (request) =>
          request.tools.some((tool) => tool.name === 'where_am_i')
            ? [call('r2', 'where_am_i', { mark: mark2 }), done('tool_use')]
            : say('gone'),
        say('done'),
      ],
      written,
    );
    await second.runtime.runTurn(session.id, 'use it again', io, signal);
    check(
      'a later turn (a new runtime) still offers it and it runs in the sandbox again',
      inSandbox(ranOn(lastResults(second.model.requests), mark2), mark2),
      lastResults(second.model.requests).slice(0, 200),
    );
  } finally {
    await handle.dispose();
  }

  // 4: negative control — the hub's own process.
  const hubHost = inProcessToolHost(await createNodeToolHost({ root: hubFolder, git: false, enforce: false }));
  const negative = runtimeOver(hubHost, [[call('w4', 'write_tool', WRITE), done('tool_use')], say('done')], written);
  const negativeSession = await negative.runtime.createSession({
    projectId: 'hub',
    title: 'hub',
    mode: 'acceptEdits',
    ceiling: { max: 'acceptEdits', reason: 'keys' },
  });
  await negative.runtime.runTurn(negativeSession.id, 'write a tool here', io, signal);
  check(
    'negative control: on an in-process host write_tool is refused and no script is saved',
    lastResults(negative.model.requests).includes('not a sandbox') && !existsSync(join(hubFolder, savedPath)),
    lastResults(negative.model.requests).slice(0, 200),
  );

  // 5: MUTANT — a gate that says yes to every host.
  const mark5 = `cc-written-${randomUUID()}`;
  const mutantTools = createWrittenTools({
    appFolder: services.config.APP_FOLDER,
    isSandboxHost: () => true,
    reservedNames: () => new Set(),
  });
  const mutant = runtimeOver(
    hubHost,
    [
      [call('w5', 'write_tool', WRITE), done('tool_use')],
      [call('r5', 'where_am_i', { mark: mark5 }), done('tool_use')],
      say('done'),
    ],
    mutantTools,
  );
  const mutantSession = await mutant.runtime.createSession({
    projectId: 'hub',
    title: 'mutant',
    mode: 'acceptEdits',
    ceiling: { max: 'acceptEdits', reason: 'keys' },
  });
  await mutant.runtime.runTurn(mutantSession.id, 'write and run it here', io, signal);
  const mutantRan = ranOn(lastResults(mutant.model.requests), mark5);
  const caught = !(
    mutantRan !== null &&
    mutantRan.mark === mark5 &&
    mutantRan.host !== hostname() &&
    !existsSync(join('/tmp', mark5))
  );
  check(
    "MUTANT caught: an always-yes gate runs the script in the hub's process (marker here, this machine's name)",
    caught && existsSync(join('/tmp', mark5)),
    `ran on ${JSON.stringify(mutantRan)}`,
  );
  rmSync(join('/tmp', mark5), { force: true });
} finally {
  rmSync(hubFolder, { recursive: true, force: true });
  await stack.stop();
}

const failed = results.filter((result) => !result.ok);
process.stdout.write(
  `\nverify-written-tools: ${String(results.length - failed.length)}/${String(results.length)} passed\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
