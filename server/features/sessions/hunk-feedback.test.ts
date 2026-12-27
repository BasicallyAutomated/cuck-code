/**
 * What the agent is told when the person does not accept all of its edit (item rejected-hunks-not-told-to-agent):
 * the write's answer names each rejected hunk (where it is in the file now, its lines) and the person's note on it,
 * and says the file on disk has only the accepted hunks. Before, a partly rejected write answered a plain success
 * and a fully rejected one only "the person rejected this edit": the agent believed its whole edit landed. Run
 * through the real flow: the runtime's write_file / edit_file over a real Node tool host, wrapped by the session's
 * reviewing host (./review.ts) and decided on the hunks' cards (./edits.ts).
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type AgentSession,
  type CheckpointPort,
  type ModeCeiling,
} from '@cuckcode/agent-runtime';
import { fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentToolContext } from '@cuckcode/agent-runtime/tools';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { ReviewHunkPart } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { decideEdit, editReview, reviewHunk } from './edits.ts';
import { LiveTurns, setLiveTurns } from './live.ts';
import { reviewingToolHost } from './review.ts';

const OWNER = { userId: 'u', orgId: null };
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };
const LINES = Array.from({ length: 20 }, (_, index) => `line ${String(index + 1)}`);
const BEFORE = `${LINES.join('\n')}\n`;
// Two changes far apart: two hunks. The first adds a line, so what follows it moves down by one on disk.
const AFTER = BEFORE.replace('line 2\n', 'line two\nline 2b\n').replace('line 18\n', 'line eighteen\n');
const ONLY_FIRST = BEFORE.replace('line 2\n', 'line two\nline 2b\n');

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function world() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hunk-feedback-'));
  await writeFile(path.join(root, 'a.txt'), BEFORE);
  const node = await createNodeToolHost({
    root,
    permissions: { mode: 'bypass', allowBypass: true, ask: () => Promise.resolve('allow_once') },
  });
  cleanups.push(async () => {
    await node.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const services = {
    log: { warn: () => undefined },
    hooks: { publishRealtime: () => Promise.resolve() },
    db: null,
    now: () => new Date(),
  } as unknown as AppServices;
  const live = new LiveTurns(services, () => Promise.resolve());
  setLiveTurns(services, live);
  live.open('run', 's1', OWNER);
  const toolHost = reviewingToolHost(
    { ...inProcessToolHost(node), checkpoints: {} as CheckpointPort },
    editReview(services, 'run', 's1', () => Promise.resolve('ask')),
  );
  const ports = fakePorts({ model: scriptedModel([]), toolHost, clock: manualClock(1_000) });
  const runtime = createRuntime(ports, CODE_PROFILE, { jsonSchemaOf: () => ({}) });
  const session: AgentSession = await runtime.createSession({
    projectId: 'p1',
    title: 't',
    mode: 'bypass',
    ceiling: CEILING,
  });
  /** One tool as a model call runs it. */
  const run = async (name: string, input: unknown) => {
    const tool = runtime.catalogue.get(name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    const checked = await tool.input['~standard'].validate(input);
    if (checked.issues !== undefined) throw new Error('invalid input');
    const context: AgentToolContext = {
      session,
      ports,
      ledger: session.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    };
    return tool.execute(context, checked.value);
  };
  /** The hunks' cards as they last went out, once the edit waits on the person. */
  const hunks = async (): Promise<ReviewHunkPart[]> => {
    const latest = (): ReviewHunkPart[] => {
      const byId = new Map<string, ReviewHunkPart>();
      for (const { event } of live.eventsOf('run'))
        if (event.type === 'part' && event.part.type === 'review_hunk')
          byId.set(event.part.id, event.part as ReviewHunkPart);
      return [...byId.values()];
    };
    await vi.waitFor(() => {
      expect(latest()).toHaveLength(2);
    });
    return latest();
  };
  const editId = (): string => {
    for (const { event } of live.eventsOf('run'))
      if (event.type === 'part' && event.part.type === 'file_edit') return event.part.id;
    throw new Error('no edit');
  };
  const disk = () => readFile(path.join(root, 'a.txt'), 'utf8');
  return { services, run, hunks, editId, disk };
}

/** What the model reads of a tool's answer. */
/** The id of the hunk card at `index` (the test fails if there is none). */
function idAt(cards: readonly ReviewHunkPart[], index: number): string {
  const card = cards[index];
  if (card === undefined) throw new Error(`no hunk card at ${String(index)}`);
  return card.id;
}

const said = (result: { readonly ok: boolean; readonly value?: unknown; readonly message?: string }): string =>
  result.ok ? JSON.stringify(result.value) : (result.message ?? '');

describe('the agent is told what the person did with its edit', () => {
  it('write_file, one hunk rejected with a note: the answer names it, where it is now, its lines and the note', async () => {
    const w = await world();
    expect(await w.run('read_file', { path: 'a.txt' })).toMatchObject({ ok: true });
    const writing = w.run('write_file', { path: 'a.txt', content: AFTER });
    const cards = await w.hunks();
    reviewHunk(w.services, 's1', idAt(cards, 1), { verdict: 'changes_requested', comment: 'keep 18 as a number' });
    reviewHunk(w.services, 's1', idAt(cards, 0), { verdict: 'approved' });
    const result = await writing;
    expect(result.ok).toBe(true);
    expect(await w.disk()).toBe(ONLY_FIRST);
    const text = said(result);
    expect(text).toContain('accepted 1 of 2');
    expect(text).toContain('only the accepted');
    // Line 18 of the old file is line 19 on disk now (the accepted hunk added a line above it).
    expect(text).toContain('line 19');
    expect(text).toContain('-line 18');
    expect(text).toContain('+line eighteen');
    expect(text).toContain('keep 18 as a number');
    expect(text).not.toContain('line two');
  });

  it('edit_file, partly accepted: the same account, and the answer counts only what was written', async () => {
    const w = await world();
    const old = LINES.slice(1, 18).join('\n');
    const edited = old.replace('line 2\n', 'line two\nline 2b\n').replace('line 18', 'line eighteen');
    const editing = w.run('edit_file', { path: 'a.txt', old_string: old, new_string: edited });
    const cards = await w.hunks();
    reviewHunk(w.services, 's1', idAt(cards, 0), { verdict: 'approved' });
    reviewHunk(w.services, 's1', idAt(cards, 1), { verdict: 'changes_requested' });
    const result = await editing;
    expect(await w.disk()).toBe(ONLY_FIRST);
    expect(result).toMatchObject({ ok: true, value: { hunks: 1, changedLines: 3 } });
    const text = said(result);
    expect(text).toContain('accepted 1 of 2');
    expect(text).toContain('+line eighteen');
  });

  it('every hunk rejected: the refusal says nothing was written, and carries each note', async () => {
    const w = await world();
    expect(await w.run('read_file', { path: 'a.txt' })).toMatchObject({ ok: true });
    const writing = w.run('write_file', { path: 'a.txt', content: AFTER });
    const cards = await w.hunks();
    reviewHunk(w.services, 's1', idAt(cards, 0), { verdict: 'changes_requested', comment: 'no new lines here' });
    decideEdit(w.services, 's1', w.editId(), { decision: 'reject' });
    const result = await writing;
    expect(result.ok).toBe(false);
    expect(await w.disk()).toBe(BEFORE);
    const text = said(result);
    expect(text).toContain('nothing was written');
    expect(text).toContain('no new lines here');
    expect(text).toContain('+line eighteen');
  });

  it("a note given with a hunk's decision on the edit's own card (decideCodeEdit) shows on its card and is told", async () => {
    const w = await world();
    expect(await w.run('read_file', { path: 'a.txt' })).toMatchObject({ ok: true });
    const writing = w.run('write_file', { path: 'a.txt', content: AFTER });
    await w.hunks();
    decideEdit(w.services, 's1', w.editId(), {
      hunks: [{ index: 1, decision: 'rejected', comment: 'eighteen stays a number' }],
    });
    expect((await w.hunks()).map((card) => [card.verdict, card.comment])).toEqual([
      ['pending', null],
      ['changes_requested', 'eighteen stays a number'],
    ]);
    decideEdit(w.services, 's1', w.editId(), { decision: 'accept' });
    const text = said(await writing);
    expect(text).toContain('accepted 1 of 2');
    expect(text).toContain("The person's note: eighteen stays a number");
  });

  it('control: a fully accepted edit answers as before', async () => {
    const w = await world();
    expect(await w.run('read_file', { path: 'a.txt' })).toMatchObject({ ok: true });
    const writing = w.run('write_file', { path: 'a.txt', content: AFTER });
    await w.hunks();
    decideEdit(w.services, 's1', w.editId(), { decision: 'accept' });
    const result = await writing;
    expect(result).toEqual({ ok: true, value: { path: 'a.txt', created: false } });
    expect(await w.disk()).toBe(AFTER);
  });
});
