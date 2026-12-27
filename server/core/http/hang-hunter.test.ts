/**
 * The hang hunter (2026-11-25: "every action hangs the entire program up"). It calls EVERY endpoint the engine
 * serves, and runs EVERY tool a code session is offered through the real session loop and the project's tool host,
 * as the one person, on the real engine over a SQLite file. While each one runs, a probe asks `GET /v1/flags` and
 * `GET /v1/code/projects?limit=50` every 50 ms (each must answer 200) and the event loop's delay is sampled. It fails, naming the endpoint or tool,
 * when:
 *   - a probe took over PROBE_FAIL_MS (1 s), or the event loop stalled over STALL_FAIL_MS (1 s) while this thread
 *     was running (its CPU time over the call at least half the stall: a busy machine's pause is only noted): the
 *     engine did not answer someone else while this ran (over 500 ms is only reported);
 *   - the database guard reported anything (server/core/db/connection-guard.ts): a write transaction held over 2 s
 *     (strict mode, on in the tests, also fails it), a write that waited over 2 s for the writer, a self-wait, a read
 *     snapshot held long, or a root-handle read that misses its own chain's uncommitted writes.
 *
 * Calls are built from what each route registered (its zod body and query, `routeSpecs`) through ../../test/
 * sample-request.ts, with every path parameter taken from PARAMS: a parameter with no entry fails the test, so the
 * list cannot drift as endpoints are added. Endpoints the engine does not register have no handler to hang (which of
 * them the app may leave unserved is server/core/http/served-endpoints.test.ts's). LONG_LIVED names the streams that
 * stay open on purpose (subscriptions): the hunter stops waiting for them after CALL_WAIT_MS, the probes still run.
 *
 * Negative control: an engine with a mutant module whose route writes, then holds its transaction across a 2.1 s
 * sleep, must be named by the same hunt.
 *
 * Run it in the late gate (`heavy --mem 14 … vitest run --project server server/core/http/hang-hunter.test.ts
 * --maxWorkers 4`), not per change: it makes every call there is.
 */
import { appendFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelEvent, ModelPort, ModelToolSpec } from '@cuckcode/agent-runtime';
import { ENDPOINTS, type CodeProject, type CodeSession, type EndpointId } from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../../features/auth/local.ts';
import { PERSON_GRANTABLE, type ServerPermission } from '../auth/permissions.ts';
import { LOCAL_MODULES } from '../../features/index.ts';
import { hostingOf, setSessionHosting } from '../../features/sessions/hosting.ts';
import { reply } from '../../features/sessions/service.ts';
import { sampleFor, sampleOf, NOTHING_UUID, type JsonSchema } from '../../test/sample-request.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { GuardKind } from '../db/connection-guard.ts';
import type { ServerModule } from '../module.ts';
import { signedIn } from './routes.ts';

const PROBE_EVERY_MS = 50;
/** What another tab of the app asks meanwhile: each must answer 200 (a probe that is refused probes nothing). */
const PROBES = ['/v1/flags', '/v1/code/projects?limit=50'] as const;
const PROBE_FAIL_MS = 1_000;
const PROBE_REPORT_MS = 500;
const STALL_FAIL_MS = 1_000;
/** How long the hunter waits for one call before it moves on (the probes ran the whole time). */
const CALL_WAIT_MS = 15_000;

/** Seeded values by parameter name; `NOTHING` is an id nothing has (the handler still runs, and answers 404). */
interface Seed {
  readonly projectId: string;
  readonly sessionId: string;
}
const NOTHING = NOTHING_UUID;
const PARAMS: Readonly<Record<string, (seed: Seed) => string>> = {
  projectId: (seed) => seed.projectId,
  sessionId: (seed) => seed.sessionId,
  kind: () => 'x',
  name: () => 'x',
  version: () => '1',
  index: () => '0',
  key: () => 'x',
  section: () => 'x',
  secretName: () => 'X',
  token: () => 'x',
  against: () => 'x',
};
/** Every other parameter is an id: `NOTHING`. Listed so a new parameter is a decision, not a default. */
const ID_PARAMS = [
  'limitId',
  'deviceId',
  'laneId',
  'linkId',
  'groupId',
  'databaseId',
  'deploymentId',
  'conversationId',
  'machineId',
  'appId',
  'runId',
  'messageId',
  'taskId',
  'serverId',
  'accountId',
  'documentId',
  'approvalId',
  'itemId',
  'memoryId',
  'spaceId',
  'workflowId',
  'callId',
  'connectorId',
  'terminalId',
  'fileId',
  'collectionId',
  'knowledgeBaseId',
  'credentialId',
  'integrationId',
  'pluginId',
  'importId',
  'transferId',
  'pageId',
  'treeId',
  'attachmentId',
  'uploadId',
  'imageId',
  'personId',
  'noteId',
  'matrixId',
  'triggerId',
  'hookId',
  'targetId',
  'areaId',
  'systemId',
  'instanceId',
  'generationId',
  'assistantId',
  'promptId',
  'policyId',
  'handBackId',
  'choiceId',
  'cellId',
  'leaseId',
  'batchId',
  'connectionId',
  'incidentId',
  'strayId',
  'userId',
  'proposalId',
  'peerId',
  'subjectId',
  'experimentId',
  'harnessId',
  'suiteId',
  'inviteId',
  'recordId',
  'toolId',
  'articleId',
  'muteId',
  'caseId',
  'requestId',
  'editId',
  'checkpointId',
  'subagentId',
  'jobId',
  'artifactId',
  'questionId',
  'skillId',
  'starterId',
  'claimId',
  'attemptId',
  'publishId',
  'cardId',
  'findingId',
  'scheduleId',
] as const;

/** Streams that stay open on purpose: the hunter stops waiting after CALL_WAIT_MS (each with why). */
const LONG_LIVED: Readonly<Partial<Record<EndpointId, string>>> = {};

/** What one call or tool did to everyone else. */
interface Finding {
  readonly what: string;
  readonly problems: readonly string[];
}

interface Report {
  readonly kind: GuardKind;
  readonly message: string;
}

/** Fills a contract path's `:params` (an unknown one is a failure of the test, by name). */
function pathOf(endpoint: EndpointId, seed: Seed, missing: string[]): string {
  return ENDPOINTS[endpoint].path.replace(/:([A-Za-z]+)/g, (_match, name: string) => {
    const known = PARAMS[name];
    if (known !== undefined) return encodeURIComponent(known(seed));
    if ((ID_PARAMS as readonly string[]).includes(name)) return NOTHING;
    missing.push(`${endpoint}: no fixture for its path parameter :${name}`);
    return NOTHING;
  });
}

function queryString(value: unknown): string {
  if (typeof value !== 'object' || value === null) return '';
  const params = new URLSearchParams();
  for (const [name, each] of Object.entries(value as Record<string, unknown>)) {
    for (const item of Array.isArray(each) ? each : [each]) {
      if (item === undefined || item === null) continue;
      params.append(name, typeof item === 'object' ? JSON.stringify(item) : String(item as string | number));
    }
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `work` resolved within `ms`, or 'waiting' (the call is left to finish on its own). */
async function within<T>(work: Promise<T>, ms: number): Promise<T | 'waiting'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'waiting'>((resolve) => {
    timer = setTimeout(() => {
      resolve('waiting');
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** `HUNT_REPORT=<file>`: every finding also as one JSON line there (for a reader working through a long list). */
function record(finding: Finding): void {
  const file = process.env['HUNT_REPORT'];
  if (file !== undefined && file !== '') appendFileSync(file, `${JSON.stringify(finding)}\n`);
}

/** This app's first own frame in a section of a report's stack (after core/db and the routes). */
function firstOwnFrame(section: string | undefined): string | null {
  if (section === undefined) return null;
  const frame = section
    .split('\n')
    .map((line) => line.trim())
    .find(
      (line) =>
        line.startsWith('at ') &&
        /server\/(features|core)\//.test(line) &&
        !/server\/core\/(db|http\/routes)\//.test(line) &&
        !line.includes('node_modules'),
    );
  return frame === undefined ? null : frame.replace(/^at /, '').replace(/.*\/server\//, 'server/');
}

/** Where a reported transaction began, and (watchIo) where it started what it waited for. */
function whereItBegan(stack: string | undefined): string {
  const [rest, io] = (stack ?? '').split('--- while it was held, it started ---');
  const began = firstOwnFrame(rest?.split('--- it began at ---')[1]);
  const waited = io === undefined ? null : `${io.trim().split('\n')[0] ?? ''} at ${firstOwnFrame(io) ?? '?'}`;
  return `${began === null ? '' : ` [${began}]`}${waited === null ? '' : ` {${waited}}`}`;
}

/** The hunt over one engine: `measure(name, run)` runs `run` with the probes and the guard watching. */
function hunter(t: TestServer) {
  const reports: Report[] = [];
  t.handle.watchIo(true);
  t.handle.reportGuard((error, kind) => {
    const where = process.env['HUNT_STACKS'] === '1' ? `\n${error.stack ?? ''}` : whereItBegan(error.stack);
    reports.push({ kind, message: `${error.message}${where}` });
  });
  const notes: string[] = [];
  return {
    notes,
    async measure(what: string, run: () => Promise<unknown>, wait = CALL_WAIT_MS): Promise<Finding | null> {
      reports.length = 0;
      const cpuBefore = process.threadCpuUsage();
      const delay = monitorEventLoopDelay({ resolution: 10 });
      delay.enable();
      const refused = new Set<string>();
      let slowest = 0;
      let slowProbe = '';
      const stop = { now: false };
      const probe = (async () => {
        while (!stop.now) {
          for (const url of PROBES) {
            const started = performance.now();
            const answered = await t.request('GET', url);
            const took = performance.now() - started;
            if (answered.statusCode !== 200) refused.add(`${url} answered ${String(answered.statusCode)}`);
            if (took > slowest) {
              slowest = took;
              slowProbe = `${url} (${String(answered.statusCode)})`;
            }
          }
          await sleep(PROBE_EVERY_MS);
        }
      })();
      const settled = run().then(
        () => undefined,
        (error: unknown) => error,
      );
      await within(settled, wait);
      // A long-lived call goes on; the probes have seen enough. A short one let go: one more round of probes.
      await sleep(PROBE_EVERY_MS * 2);
      stop.now = true;
      await probe;
      delay.disable();
      const stall = delay.max / 1e6;
      // A stall this thread did not spend running (its CPU time over the call is far below it) was the machine
      // being busy (other test workers), not this engine's code: noted, never a finding.
      const cpu = process.threadCpuUsage(cpuBefore);
      const cpuMs = (cpu.user + cpu.system) / 1000;
      const problems: string[] = [];
      if (slowest > PROBE_FAIL_MS) problems.push(`a probe waited ${String(Math.round(slowest))} ms (${slowProbe})`);
      else if (slowest > PROBE_REPORT_MS) notes.push(`${what}: a probe waited ${String(Math.round(slowest))} ms`);
      if (stall > STALL_FAIL_MS && cpuMs < stall / 2) {
        notes.push(
          `${what}: the loop stalled ${String(Math.round(stall))} ms on ${String(Math.round(cpuMs))} ms of CPU`,
        );
      } else if (stall > STALL_FAIL_MS) problems.push(`the event loop stalled ${String(Math.round(stall))} ms`);
      else if (stall > PROBE_REPORT_MS) notes.push(`${what}: the event loop stalled ${String(Math.round(stall))} ms`);
      for (const report of reports) problems.push(`${report.kind}: ${report.message}`);
      for (const probe of refused) problems.push(`a probe was refused: ${probe}`);
      if (problems.length === 0) return null;
      record({ what, problems });
      return { what, problems };
    },
  };
}

/** Every registered endpoint as a call (GETs, then streams, then writes, then deletes: the seed survives longest). */
function calls(t: TestServer, seed: Seed, missing: string[]) {
  const rank = (endpoint: EndpointId) => {
    const row = ENDPOINTS[endpoint];
    if (row.method === 'GET') return 0;
    if (row.kind === 'stream') return 1;
    return row.method === 'DELETE' ? 3 : 2;
  };
  return [...t.built.endpoints]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((endpoint) => {
      const row = ENDPOINTS[endpoint];
      const spec = t.built.routeSpecs.get(endpoint);
      const path = pathOf(endpoint, seed, missing);
      const query = spec?.query === undefined ? '' : queryString(sampleFor(spec.query, seed.projectId));
      const body = spec?.body === undefined ? undefined : sampleFor(spec.body, seed.projectId);
      return {
        endpoint,
        what: `${row.method} ${row.path} (${endpoint})`,
        run: () =>
          t.request(row.method, `${path}${query}`, {
            ...(row.method === 'GET' || row.method === 'DELETE' ? {} : { body: body ?? {} }),
          }),
      };
    });
}

/** A new code session in `projectId`, in Bypass (no prompts, no reviewer): set on its row, as the hub's calls may. */
async function freshSession(t: TestServer, projectId: string): Promise<string> {
  const session = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
    body: { toolHost: 'server', permissionMode: 'ask' },
  });
  expect(session.statusCode, session.body).toBe(200);
  const sessionId = session.json<CodeSession>().id;
  await sql`update agent_sessions set mode = 'bypass' where id = ${sessionId}`.execute(t.handle.db);
  return sessionId;
}

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/** A model that calls `next.tool` once with a minimal input of its own schema, then ends the turn. */
interface NextTool {
  tool: string | null;
  /** This turn's call id (each turn its own: the history holds the earlier ones). */
  callId: string;
  offered: readonly ModelToolSpec[];
  /** Each tool's answer, by name: `ok` or the start of its error (a refusal still ran its checks). */
  readonly answers: Map<string, string>;
}

function toolCallingModel(next: NextTool): ModelPort {
  return {
    async *stream(request) {
      next.offered = request.tools;
      // The session's history holds every earlier turn: this turn's call is the one with this turn's id.
      const result = request.messages
        .flatMap((m) => m.content)
        .find((part) => part.type === 'tool_result' && part.toolUseId === next.callId);
      if (result?.type === 'tool_result' && next.tool !== null) {
        next.answers.set(next.tool, result.isError ? `error: ${result.content.slice(0, 120)}` : 'ok');
      }
      const spec = request.tools.find((tool) => tool.name === next.tool);
      if (result === undefined && spec !== undefined) {
        const schema: JsonSchema = spec.inputSchema;
        yield { type: 'tool_use', id: next.callId, name: spec.name, input: sampleOf(schema, schema) };
        yield done('tool_use');
        return;
      }
      await Promise.resolve();
      yield { type: 'text.delta', text: 'Done.' };
      yield done('end_turn');
    },
  };
}

/** Tools the hunt does not run (each with why); every other one a session is offered is run. */
const NOT_RUN: Readonly<Record<string, string>> = {};

describe('the hang hunter: no endpoint or tool keeps the engine from answering', () => {
  let t: TestServer;
  let seed: Seed;
  const next: NextTool = { tool: null, callId: '', offered: [], answers: new Map() };

  beforeAll(async () => {
    t = await testServer();
    const base = hostingOf(t.built.services);
    setSessionHosting(t.built.services, { ...base, model: () => toolCallingModel(next) });
    const project = await t.request('POST', '/v1/code/projects', { body: { name: 'Hunt', source: { kind: 'empty' } } });
    expect(project.statusCode, project.body).toBe(200);
    const projectId = project.json<CodeProject>().id;
    await t.request('PUT', `/v1/code/projects/${projectId}/file`, {
      body: { path: 'notes.md', content: 'hello\n', baseEtag: null },
    });
    seed = { projectId, sessionId: await freshSession(t, projectId) };
  }, 60_000);
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
  });

  it('every tool a code session is offered, run through the session loop and the tool host', async () => {
    const hunt = hunter(t);
    // The person as a hub-started Bypass session carries them (the app link's grants): every tool runs, no card.
    const local = await localPrincipal(t.handle.db, new Date());
    const principal = { ...local, server: { permissions: new Set<ServerPermission>(PERSON_GRANTABLE) } };
    /** One turn in a session of its own (a tool that changes the session's state, a plan, leaves the next alone). */
    let controller = new AbortController();
    const turn = async (runKey: string) => {
      const sessionId = await freshSession(t, seed.projectId);
      controller = new AbortController();
      for await (const event of reply(t.built.services, principal, sessionId, runKey, 'go', controller.signal)) {
        // A card or a question the person would answer: refused, so the turn ends (the tool ran up to asking).
        if (event.type === 'message.part' && 'status' in event.part && event.part.status === 'pending') {
          if (next.tool !== null && !next.answers.has(next.tool)) next.answers.set(next.tool, 'asked the person');
          controller.abort();
        }
      }
    };
    next.tool = null;
    await turn('hunt-list');
    const tools = next.offered.map((tool) => tool.name).filter((name) => NOT_RUN[name] === undefined);
    expect(tools.length).toBeGreaterThan(10);
    const findings: Finding[] = [];
    for (const [index, tool] of tools.entries()) {
      next.tool = tool;
      next.callId = `hunt-${String(index)}`;
      const finding = await hunt.measure(`tool ${tool}`, () => turn(`hunt-${String(index)}`));
      if (finding !== null) findings.push(finding);
      // A tool that waits for the person past the hunter's wait (`ask_user`) is left asking: its turn is stopped.
      if (!next.answers.has(tool)) next.answers.set(tool, 'left waiting for the person');
      controller.abort();
    }
    next.tool = null;
    const ran = tools.filter((tool) => next.answers.get(tool) === 'ok').length;
    console.info(`hang hunter: ${String(tools.length)} tools; ${String(ran)} answered ok, the rest refused or failed`);
    if (process.env['HUNT_VERBOSE'] === '1') for (const [tool, answer] of next.answers) console.info(tool, answer);
    expect(next.answers.size).toBe(tools.length);
    if (hunt.notes.length > 0)
      console.warn(`hang hunter (tools), over ${String(PROBE_REPORT_MS)} ms:\n${hunt.notes.join('\n')}`);
    expect(findings).toEqual([]);
  }, 1_800_000);

  it('deeper flows: a chunked upload placed in the project, git, a knowledge re-index and its jobs', async () => {
    const hunt = hunter(t);
    const findings: Finding[] = [];
    const step = async (what: string, run: () => Promise<unknown>) => {
      const finding = await hunt.measure(what, run);
      if (finding !== null) findings.push(finding);
    };
    const ok = (answer: { statusCode: number; body: string }, what: string) => {
      expect(answer.statusCode, `${what}: ${answer.body.slice(0, 300)}`).toBeLessThan(300);
    };
    const projectId = seed.projectId;
    // A chunked upload of four chunks (the last one short), each its own request, then placed in the project's tree.
    const chunk = t.config.UPLOAD_CHUNK_BYTES;
    const size = chunk * 3 + 1234;
    const bytes = new Uint8Array(size).map((_, at) => at % 251);
    let uploadId = '';
    await step('flow: createUpload (four chunks)', async () => {
      const created = await t.request('POST', '/v1/uploads', {
        body: { name: 'big.bin', mimeType: 'application/octet-stream', sizeBytes: size },
      });
      ok(created, 'createUpload');
      uploadId = created.json<{ uploadId: string }>().uploadId;
    });
    for (let index = 0; index * chunk < size; index += 1) {
      await step(`flow: uploadChunk ${String(index)}`, async () => {
        const part = bytes.subarray(index * chunk, Math.min(size, (index + 1) * chunk));
        ok(await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, { body: part }), 'uploadChunk');
      });
    }
    await step('flow: completeUpload', async () => {
      ok(await t.request('POST', `/v1/uploads/${uploadId}/complete`, { body: {} }), 'completeUpload');
    });
    await step('flow: placeCodeUpload', async () => {
      ok(
        await t.request('POST', `/v1/code/projects/${projectId}/uploads`, { body: { uploadId, path: 'big.bin' } }),
        'placeCodeUpload',
      );
    });
    // Git: files written, committed, a branch made and switched to, the status read.
    for (let index = 0; index < 40; index += 1) {
      await t.request('PUT', `/v1/code/projects/${projectId}/file`, {
        body: {
          path: `src/m${String(index)}.ts`,
          content: `export const v${String(index)} = ${String(index)};\n`,
          baseEtag: null,
        },
      });
    }
    await step('flow: commitCode', async () => {
      ok(
        await t.request('POST', `/v1/code/projects/${projectId}/git/commits`, {
          body: { message: 'hunt: forty files' },
        }),
        'commitCode',
      );
    });
    await step('flow: createCodeBranch (and switch)', async () => {
      ok(
        await t.request('POST', `/v1/code/projects/${projectId}/git/branches`, {
          body: { name: 'hunt-branch', switch: true },
        }),
        'createCodeBranch',
      );
    });
    await step('flow: getCodeGitStatus', async () => {
      ok(await t.request('GET', `/v1/code/projects/${projectId}/git/status`), 'getCodeGitStatus');
    });
    // The knowledge index: a full re-index asked for, then the background jobs it queued run (the index itself).
    await step('flow: reindexKnowledge (full)', async () => {
      ok(
        await t.request('POST', `/v1/code/projects/${projectId}/knowledge-index/reindex`, { body: { mode: 'full' } }),
        'reindexKnowledge',
      );
    });
    let ran = 0;
    await step('flow: the queued jobs (the index run)', async () => {
      ran = await t.runJobs();
    });
    expect(ran).toBeGreaterThan(0);
    // The index really ran over the files (a hunt over a job that did nothing would prove nothing).
    const state = await sql<{ files_indexed: number }>`select files_indexed from knowledge_index_state
      where project_id = ${projectId}`.execute(t.handle.db);
    expect(state.rows[0]?.files_indexed ?? 0).toBeGreaterThanOrEqual(40);
    expect(findings).toEqual([]);
  }, 600_000);

  it('every endpoint the engine serves', async () => {
    const hunt = hunter(t);
    const missing: string[] = [];
    const all = calls(t, seed, missing);
    expect(missing).toEqual([]);
    expect(all.length).toBeGreaterThan(300);
    const findings: Finding[] = [];
    const answers = new Map<string, string[]>();
    for (const call of all) {
      const wait = LONG_LIVED[call.endpoint] === undefined ? CALL_WAIT_MS : 1_000;
      const finding = await hunt.measure(
        call.what,
        async () => {
          const answer = await call.run();
          const status = `${String(Math.floor(answer.statusCode / 100))}xx`;
          const detail = status === '5xx' && process.env['HUNT_VERBOSE'] === '1' ? `=${answer.body.slice(0, 200)}` : '';
          answers.set(status, [...(answers.get(status) ?? []), `${call.endpoint}${detail}`]);
        },
        wait,
      );
      if (finding !== null) findings.push(finding);
    }
    // What the calls answered: a handler that answered (2xx, 4xx after its own checks) ran; a 400 may be the
    // schema's. Printed for the reader; a hang shows up in `findings`, whatever a call answered.
    console.info(
      `hang hunter: ${String(all.length)} endpoints; ${[...answers].map(([status, ids]) => `${status} ${String(ids.length)}`).join(', ')}`,
    );
    if (process.env['HUNT_VERBOSE'] === '1') for (const [status, ids] of answers) console.info(status, ids.join(' '));
    if (hunt.notes.length > 0)
      console.warn(`hang hunter (endpoints), over ${String(PROBE_REPORT_MS)} ms:\n${hunt.notes.join('\n')}`);
    expect(findings).toEqual([]);
  }, 1_800_000);
});

/** The mutant: a route that writes, then holds its transaction across a 2.1 s sleep (what the hunter exists for). */
const MUTANT_ENDPOINT = 'listVoices' satisfies EndpointId;
const mutantModule: ServerModule = {
  id: 'hang-hunter-mutant',
  routes(routes) {
    routes.add(MUTANT_ENDPOINT, { response: null }, async ({ ctx }) => {
      signedIn(ctx);
      await sql`insert into rate_limit_counters (bucket, key_hash, window_start, count) values ('mutant', 'x', ${new Date()}, 1)`.execute(
        ctx.db,
      );
      await sleep(2_100);
      return null;
    });
  },
};

describe('the hang hunter, negative control', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({}, [...LOCAL_MODULES, mutantModule]);
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });

  it('names a route that holds its write transaction across a sleep', async () => {
    const hunt = hunter(t);
    const seed: Seed = { projectId: NOTHING, sessionId: NOTHING };
    const missing: string[] = [];
    const mutant = calls(t, seed, missing).find((call) => call.endpoint === MUTANT_ENDPOINT);
    expect(mutant).toBeDefined();
    if (mutant === undefined) return;
    const finding = await hunt.measure(mutant.what, mutant.run);
    expect(finding?.what).toContain(MUTANT_ENDPOINT);
    // Named twice: held past 2 s (strict mode fails it), and held across the event loop (the sleep's timer).
    expect(finding?.problems.some((problem) => problem.startsWith('long-hold:'))).toBe(true);
    expect(finding?.problems.some((problem) => problem.startsWith('held-across-io:'))).toBe(true);
  }, 60_000);
});
