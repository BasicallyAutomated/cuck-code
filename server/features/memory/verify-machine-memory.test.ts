/**
 * cc/memlane proof (2026-11-20): Cuck Code keeps a memory of the person's MACHINES, learns from its own ERRORS,
 * never keeps a READING OF THE MOMENT as a fact, and keeps PINNED notes in every turn. In local mode on SQLite, through
 * the real job queue (`memory.extract`, `memory.profile`), the real routes and the real session memory
 * (./session.ts), with a scripted stand-in extractor model (it reads the prompt it is sent, as a model would):
 *
 *  1  MACHINE NOTES: a session whose turn used `run_on_machine` on machine M yields notes ANCHORED TO M (not to the
 *     person), M gets a machine profile, the next turn's fixed block lists M with its profile's first line, and the
 *     next call that targets M (`run_on_machine` through the session's machines port) answers with M's profile and the
 *     lesson; `list_machines` carries the profile beside M.
 *  2  ERRORS: the turn's failed call (tool mode, its error) and the retry that worked (`changed: shell=true`) are in
 *     the extractor's input, the command's OUTPUT is not, a secret in an error is redacted, and the lesson is a `tool`
 *     note for `run_on_machine` at M.
 *  3  NO MOMENTARY STATE, which the model proposed, are not
 *     stored, at the machine or at the person.
 *  4  PINS: a pinned note is in every turn's fixed block (byte-identical twice); unpinned, it is not; a list says how
 *     many pins fit (over the budget is said, never dropped silently).
 *
 * Negative control: on the base (cc/chatagent 5477687b) every one of the four fails (no machine anchor, tool names only
 * in the extractor's input, the person-scoped reading stored, no pin).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExtractorModel } from '@cuckcode/memory';
import type { AgentSession, Turn } from '@cuckcode/agent-runtime';
import type { SharedMemory, SharedMemoryPage } from '../../../src/api/contract/index.ts';
import type { MachinesPort } from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { createMemoryModule } from './module.ts';
import { projectIdsFromMembership } from './project-membership.ts';
import { sessionMemoryFor } from './session.ts';

const MACHINE = 'm_build01';
const TOOL_ERROR = 'A tool call needs the folder it runs in (root)';
const OUTPUT = 'Filesystem Size Used Avail OUTPUT-NEVER-LEARNED';
const LESSON =
  'On build01 run_on_machine fails in tool mode (it asks for the folder it runs in); run the command with shell: true.';
const FACT = 'build01 runs AlmaLinux 9 on a Threadripper with 128 GB of RAM.';
const PROFILE = `build01 is an AlmaLinux 9 Threadripper workstation. ${LESSON}`;

/** Every request the stand-in model got. */
const requests: { readonly system: string; readonly prompt: string }[] = [];

/** An extraction request (its source between tags), told apart by what it carries, as on any build. */
const isExtraction = (request: { readonly prompt: string }): boolean => request.prompt.includes('<source kind=');

/** The stand-in model: what a careful extractor would answer for what the prompt shows, plus two bad readings. */
const model: ExtractorModel = {
  complete(request) {
    requests.push(request);
    if (isExtraction(request)) {
      const machine = /<machines>\n- (\S+): /.exec(request.prompt)?.[1] ?? null;
      const failed = /\(tool failed: run_on_machine on \S+ \[mode tool\]/.test(request.prompt);
      const fixed =
        /\(tool worked: run_on_machine on \S+ \[mode shell, shell=true\] after it failed; changed: shell=true\)/.test(
          request.prompt,
        );
      const scope = machine === null ? { scope: 'person' } : { scope: 'machine', machineId: machine };
      const proposals = [
        ...(failed && fixed
          ? [{ text: LESSON, kind: 'tool', toolName: 'run_on_machine', confidence: 0.9, sourceKind: 'model', ...scope }]
          : []),
        { text: FACT, kind: 'fact', toolName: null, confidence: 0.9, sourceKind: 'model', ...scope },
        // Readings of the moment, which a careless extractor proposes: never kept.
        {
          text: 'build01 /home is 100% full, 11 GB free.',
          kind: 'fact',
          toolName: null,
          confidence: 0.9,
          sourceKind: 'tool-result',
          ...scope,
        },
        {
          text: 'Their workstation currently has 27 GB of swap in use.',
          kind: 'fact',
          scope: 'person',
          toolName: null,
          confidence: 0.9,
          sourceKind: 'model',
        },
      ];
      return Promise.resolve(JSON.stringify(proposals));
    }
    if (request.system.includes('ONE computer')) return Promise.resolve(PROFILE);
    // Consolidation: everything here is new.
    if (request.system.startsWith('You keep a shared memory tidy')) return Promise.resolve('{"action":"add"}');
    return Promise.resolve('Prefers short answers.');
  },
};

describe('cc/memlane: machine notes, error lessons, no momentary state, pins (local mode)', () => {
  let t: TestServer;
  let projectId: string;
  let sessionId: string;

  beforeAll(async () => {
    const modules = LOCAL_MODULES.map((module) =>
      module.id === 'memory' ? createMemoryModule({ projectIdsFor: projectIdsFromMembership, model }) : module,
    );
    t = await testServer({}, modules);
    const created = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Memlane', source: { kind: 'empty' } },
    });
    projectId = created.json<{ id: string }>().id;
    const now = t.now();
    await t.built.services.db
      .$extendTables<MachinesTables>()
      .insertInto('machines')
      .values({
        id: MACHINE,
        owner_id: LOCAL_USER_ID,
        name: 'build01',
        os: 'linux',
        arch: 'x86_64',
        tool_host_version: '0.0.0',
        protocol: '1.3',
        fingerprint: 'f'.repeat(64),
        public_key: null,
        tools: '[]',
        sandboxes: false,
        gpu: true,
        enforcement: null,
        is_hub_host: false,
        worker_enabled: true,
        paired_at: now,
        connected_at: null,
        last_seen_at: now,
        revoked_at: null,
      })
      .execute();
    sessionId = randomUUID();
    const db = t.built.services.db.$extendTables<{
      agent_sessions: Record<string, unknown>;
      agent_turns: Record<string, unknown>;
    }>();
    await db
      .insertInto('agent_sessions')
      .values({
        id: sessionId,
        user_id: LOCAL_USER_ID,
        org_id: LOCAL_ORG_ID,
        project_id: projectId,
        profile: 'code',
        mode: 'ask',
        title: 'Check the build box',
        status: 'idle',
        ledger: JSON.stringify({ kind: 'session', projectId, sessionId }),
        created_at: now,
        updated_at: now,
      })
      .execute();
    const turn: Turn = {
      id: randomUUID(),
      sessionId,
      status: 'done',
      input: 'How much disk is left on build01?',
      startedAt: now.getTime(),
      endedAt: now.getTime(),
      error: null,
      steps: [
        {
          kind: 'model',
          index: 0,
          text: 'Let me look at build01 (AlmaLinux 9, the Threadripper).',
          toolCalls: [],
          stopReason: 'tool_use',
          modelId: 'fake/echo',
          tier: null,
        },
        {
          kind: 'tool',
          index: 1,
          call: { id: 'c1', name: 'run_on_machine', input: { machineId: MACHINE, command: 'df -h' } },
          outcome: {
            ok: false,
            reason: 'failed',
            message: `${TOOL_ERROR}; token=ghp_${'a1B2c3D4e5'.repeat(4)}`,
          },
          decision: 'mode',
          durationMs: 5,
        },
        {
          kind: 'tool',
          index: 2,
          call: { id: 'c2', name: 'run_on_machine', input: { machineId: MACHINE, command: 'df -h', shell: true } },
          outcome: { ok: true, value: { machineName: 'build01', exitCode: 0, output: OUTPUT, truncated: false } },
          decision: 'mode',
          durationMs: 7,
        },
      ],
    };
    await db
      .insertInto('agent_turns')
      .values({
        id: turn.id,
        session_id: sessionId,
        user_id: LOCAL_USER_ID,
        status: 'done',
        turn: JSON.stringify(turn),
        started_at: now,
        updated_at: now,
      })
      .execute();
    // The pass over the session (what the sweep queues once it is quiet), then the jobs it queues (profiles).
    await enqueue(t.built.services.db, 'memory.extract', {
      orgId: LOCAL_ORG_ID,
      job: { kind: 'extract', source: { kind: 'session', id: sessionId, personId: LOCAL_USER_ID } },
    });
    for (let i = 0; i < 4; i += 1) if ((await t.runJobs()) === 0) break;
  });
  afterAll(async () => t.close());

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  const session = (): AgentSession => ({
    id: sessionId,
    projectId,
    profile: 'code',
    mode: 'ask',
    parentId: null,
    subagent: null,
    title: 'next turn',
    status: 'idle',
    ledger: { kind: 'session', projectId, sessionId },
    createdAt: 0,
    updatedAt: 0,
  });

  async function memory() {
    const principal = await localPrincipal(t.handle.db, t.now());
    const found = sessionMemoryFor(t.built.services, principal, { projectIdsFor: projectIdsFromMembership });
    if (found === null) throw new Error('no session memory');
    return found;
  }

  const notesAt = (kind: string, id: string) =>
    call<SharedMemoryPage>('GET', `/v1/memory/items?anchorKind=${kind}&anchorId=${encodeURIComponent(id)}`);

  it('1: a session on machine M yields notes anchored to M, and the next turn on M reads them', async () => {
    const page = await notesAt('machine', MACHINE);
    expect(page.memories.map((m) => m.text).sort()).toEqual([FACT, LESSON].sort());
    expect(page.memories.every((m) => m.anchor.kind === 'machine' && m.anchor.id === MACHINE)).toBe(true);
    // The machine's profile, written from its notes by the profile job, comes with its list.
    expect(page.profile).toBe(PROFILE);
    // Nothing about the machine landed on the person.
    const mine = await call<SharedMemoryPage>('GET', '/v1/memory/items?scope=mine');
    expect(mine.memories.map((m) => m.text)).not.toContain(FACT);

    const turnMemory = await memory();
    const block = await turnMemory.port.fixedBlock(session(), new AbortController().signal);
    expect(block).toContain(`- build01 (${MACHINE}): build01 is an AlmaLinux 9 Threadripper workstation.`);
    // The next call that targets M answers with M's profile and the lesson (through the session's machines port).
    const inner: MachinesPort = {
      list: () =>
        Promise.resolve({
          visible: [
            {
              machineId: MACHINE,
              name: 'build01',
              os: 'linux',
              arch: 'x86_64',
              mine: true,
              connected: true,
              workerEnabled: true,
              level: 'full',
              gpu: true,
              lastSeenAt: t.now().toISOString(),
              reachedBy: 'autohub',
              folder: null,
              modes: ['tools', 'shell'],
              toolsNeedFolder: true,
              noToolsBecause: null,
            },
          ],
          notVisible: 0,
        }),
      run: () =>
        Promise.resolve({
          ok: true,
          value: { machineName: 'build01', reachedBy: 'autohub', exitCode: 0, output: '', truncated: false, ms: 1 },
        }),
    };
    const port = turnMemory.withMachineMemory(inner);
    const listed = await port.list(session());
    expect(listed.visible[0]?.memory).toBe(PROFILE);
    const ran = await port.run?.(session(), { machineId: MACHINE, command: 'run_on_machine shell df' });
    expect(ran?.ok === true ? ran.value.memory?.profile : null).toBe(PROFILE);
    expect(ran?.ok === true ? ran.value.memory?.notes : '').toContain('shell: true');
  });

  it('2: the failed call and the fix that worked reach the extractor (never the output), and the lesson is kept', async () => {
    const input = requests.find(isExtraction)?.prompt ?? '';
    expect(input).toContain(`<machines>\n- ${MACHINE}: build01`);
    expect(input).toContain(`(tool failed: run_on_machine on ${MACHINE} [mode tool]: failed: ${TOOL_ERROR}`);
    expect(input).toContain(
      `(tool worked: run_on_machine on ${MACHINE} [mode shell, shell=true] after it failed; changed: shell=true)`,
    );
    expect(input).not.toContain('OUTPUT-NEVER-LEARNED');
    // The secret scan ran over the error: the token is its marker, never its value.
    expect(input).not.toContain('a1B2c3D4e5a1B2c3D4e5');
    const lesson = (await notesAt('machine', MACHINE)).memories.find((m) => m.text === LESSON);
    expect(lesson).toMatchObject({ kind: 'tool', toolName: 'run_on_machine', status: 'published' });
  });

  it('3: a reading of the moment is never kept as a lasting note', async () => {
    const all = await call<SharedMemoryPage>('GET', '/v1/memory/items?limit=100');
    const texts = all.memories.map((m) => m.text).join('\n');
    expect(texts).not.toMatch(/100% full|11 GB free|swap in use/);
    // The extractor was told so, too.
    expect(requests.find(isExtraction)?.system).toContain('Never save a momentary reading');
  });

  it('4: a pinned note rides every turn’s fixed block; unpinned, it does not', async () => {
    const note = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'Always answer with the command first.',
      kind: 'preference',
      scope: 'person',
    });
    const turnMemory = await memory();
    const block = () => turnMemory.port.fixedBlock(session(), new AbortController().signal);
    expect(await block()).not.toContain(note.text);

    const pinned = await call<SharedMemory>('PATCH', `/v1/memory/items/${note.id}`, { pinned: true });
    expect(pinned).toMatchObject({ id: note.id, pinned: true, text: note.text });
    const first = await block();
    expect(first).toContain(`## Always keep in mind (pinned by the person)\n- ${note.text}`);
    // Byte-stable between turns (prompt caching).
    expect(await block()).toBe(first);
    const page = await call<SharedMemoryPage>('GET', '/v1/memory/items?pinned=true');
    expect(page.memories.map((m) => m.id)).toEqual([note.id]);
    expect(page.pins).toMatchObject({ pinned: 1, inBlock: 1 });

    // Over the budget: said in the list (inBlock < pinned), the oldest pin still rides.
    const long = await call<SharedMemory>('POST', '/v1/memory/items', {
      text: 'x'.repeat(480),
      kind: 'fact',
      scope: 'person',
      pinned: true,
    });
    for (let i = 0; i < 2; i += 1)
      await call<SharedMemory>('POST', '/v1/memory/items', {
        text: `${'y'.repeat(470)} ${String(i)}`,
        kind: 'fact',
        scope: 'person',
        pinned: true,
      });
    const over = await call<SharedMemoryPage>('GET', '/v1/memory/items?pinned=true');
    expect(over.pins.pinned).toBe(4);
    expect(over.pins.inBlock).toBeLessThan(4);
    expect(await block()).toContain(note.text);
    expect(long.pinned).toBe(true);

    await call<SharedMemory>('PATCH', `/v1/memory/items/${note.id}`, { pinned: false });
    expect(await block()).not.toContain(note.text);
  });
});
