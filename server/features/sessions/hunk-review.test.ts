/**
 * Per-hunk review of a pending edit (backlog per-hunk-review): each hunk of an edit waiting in Manual is a
 * `review_hunk` card of its own (a stable id), decided on its own (`reviewCodeHunk`, or `decideCodeEdit` naming that
 * hunk); the edit waits until every hunk is decided, Accept all / Reject all decide only the hunks still waiting, and
 * the file is written with only the accepted hunks. Before, the first hunk named decided the whole edit (every other
 * hunk rejected) and nothing put a hunk up as a card.
 */
import type { CheckpointPort, ToolHostPort } from '@cuckcode/agent-runtime';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { FileEditHunk, FileEditPart, ReviewHunkPart } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { decideEdit, decideHunks, editReview, reviewHunk } from './edits.ts';
import { LiveTurns, setLiveTurns } from './live.ts';
import { reviewingToolHost } from './review.ts';

const OWNER = { userId: 'u', orgId: null };
const LINES = Array.from({ length: 20 }, (_, index) => `line ${String(index + 1)}`);
const BEFORE = `${LINES.join('\n')}\n`;
// Two changes far apart: two hunks (3 lines of context each).
const AFTER = BEFORE.replace('line 2\n', 'line two\n').replace('line 18\n', 'line eighteen\n');
const ONLY_FIRST = BEFORE.replace('line 2\n', 'line two\n');
const ONLY_SECOND = BEFORE.replace('line 18\n', 'line eighteen\n');

function world() {
  const services = {
    log: { warn: () => undefined },
    hooks: { publishRealtime: () => Promise.resolve() },
    db: null,
    now: () => new Date(),
  } as unknown as AppServices;
  const live = new LiveTurns(services, () => Promise.resolve());
  setLiveTurns(services, live);
  live.open('run', 's1', OWNER);
  const writes: string[] = [];
  const inner = {
    checkpoints: {},
    onPermissionRequest: () => () => undefined,
    call: (request: {
      readonly tool: string;
      readonly input: { readonly path: string; readonly content?: string };
    }) => {
      if (request.tool === 'fs.read')
        return Promise.resolve({
          ok: true,
          output: { path: request.input.path, content: Buffer.from(BEFORE).toString('base64'), etag: 'e1' },
        });
      if (request.tool === 'fs.write') {
        writes.push(request.input.content ?? '');
        return Promise.resolve({ ok: true, output: { path: request.input.path, etag: 'e2', size: 1, created: false } });
      }
      return Promise.reject(new Error(`unexpected ${request.tool}`));
    },
  };
  const host = reviewingToolHost(
    inner as unknown as ToolHostPort & { readonly checkpoints: CheckpointPort },
    editReview(services, 'run', 's1', () => Promise.resolve('ask')),
  );
  const controller = new AbortController();
  const written = host.call(
    { tool: 'fs.write', input: { path: 'a.txt', content: AFTER } },
    {
      signal: controller.signal,
    },
  );
  /** Each card as it last went out, in the order it first did. */
  const cards = (): Map<string, { readonly type: string; readonly id: string }> => {
    const byId = new Map<string, { readonly type: string; readonly id: string }>();
    for (const { event } of live.eventsOf('run')) if (event.type === 'part') byId.set(event.part.id, event.part);
    return byId;
  };
  const edit = (): FileEditPart => [...cards().values()].find((part) => part.type === 'file_edit') as FileEditPart;
  const hunks = (): ReviewHunkPart[] =>
    [...cards().values()].filter((part): part is ReviewHunkPart => part.type === 'review_hunk');
  return { services, live, writes, written, controller, edit, hunks };
}

/** The id of the hunk card at `index` (the test fails if there is none). */
function idAt(cards: readonly ReviewHunkPart[], index: number): string {
  const card = cards[index];
  if (card === undefined) throw new Error(`no hunk card at ${String(index)}`);
  return card.id;
}

/** The world once its edit waits on the person. */
async function waiting() {
  const w = world();
  await vi.waitFor(() => {
    expect(w.edit()).toBeDefined();
  });
  return w;
}

describe('a pending edit, hunk by hunk', () => {
  it('puts each hunk up as a review_hunk card of its own, with an id that stays as it is decided', async () => {
    const w = await waiting();
    const edit = w.edit();
    expect(edit.hunks).toHaveLength(2);
    const shown = w.hunks();
    expect(
      shown.map((card) => ({ path: card.path, by: card.by, verdict: card.verdict, lines: card.hunk.lines })),
    ).toEqual(edit.hunks.map((hunk) => ({ path: 'a.txt', by: 'person', verdict: 'pending', lines: hunk.lines })));
    expect(new Set(shown.map((card) => card.id)).size).toBe(2);
    reviewHunk(w.services, 's1', idAt(shown, 0), { verdict: 'approved' });
    expect(w.hunks().map((card) => card.id)).toEqual(shown.map((card) => card.id));
  });

  it('accepting one hunk leaves the edit waiting; once every hunk is decided only the accepted ones are written', async () => {
    const w = await waiting();
    const id = w.edit().id;
    const first = decideEdit(w.services, 's1', id, { hunks: [{ index: 0, decision: 'accepted' }] });
    expect(first.status).toBe('pending');
    expect(first.hunks.map((hunk) => hunk.decision)).toEqual(['accepted', 'pending']);
    expect(w.live.waitsOnPerson('s1')).toBe(true);
    expect(w.writes).toEqual([]);
    expect(w.hunks().map((card) => card.verdict)).toEqual(['approved', 'pending']);
    decideEdit(w.services, 's1', id, { hunks: [{ index: 1, decision: 'rejected' }] });
    await w.written;
    expect(w.writes).toEqual([ONLY_FIRST]);
    expect(w.edit().status).toBe('applied');
    expect(w.edit().hunks.map((hunk) => hunk.decision)).toEqual(['accepted', 'rejected']);
    expect(w.hunks().map((card) => card.verdict)).toEqual(['approved', 'changes_requested']);
  });

  it('the review action decides one hunk by its card (with its note); Accept all then decides only the rest', async () => {
    const w = await waiting();
    const second = idAt(w.hunks(), 1);
    const reviewed = reviewHunk(w.services, 's1', second, { verdict: 'changes_requested', comment: 'keep 18' });
    expect(reviewed).toMatchObject({ id: second, verdict: 'changes_requested', comment: 'keep 18' });
    expect(w.writes).toEqual([]);
    decideEdit(w.services, 's1', w.edit().id, { decision: 'accept' });
    await w.written;
    expect(w.writes).toEqual([ONLY_FIRST]);
    expect(w.hunks().map((card) => [card.verdict, card.comment])).toEqual([
      ['approved', null],
      ['changes_requested', 'keep 18'],
    ]);
  });

  it('Reject all decides only the rest: a hunk already accepted is written', async () => {
    const w = await waiting();
    const second = idAt(w.hunks(), 1);
    reviewHunk(w.services, 's1', second, { verdict: 'approved' });
    decideEdit(w.services, 's1', w.edit().id, { decision: 'reject' });
    await w.written;
    expect(w.writes).toEqual([ONLY_SECOND]);
  });

  it('negative controls: an unknown hunk, another session, and a stop (nothing written, every card settled)', async () => {
    const w = await waiting();
    const first = idAt(w.hunks(), 0);
    expect(() => reviewHunk(w.services, 's1', 'nope', { verdict: 'approved' })).toThrow();
    expect(() => reviewHunk(w.services, 'other', first, { verdict: 'approved' })).toThrow();
    reviewHunk(w.services, 's1', first, { verdict: 'approved' });
    w.controller.abort();
    const result = await w.written;
    expect(result.ok).toBe(false);
    expect(w.writes).toEqual([]);
    expect(w.edit().status).toBe('rejected');
    expect(w.hunks().map((card) => card.verdict)).toEqual(['changes_requested', 'changes_requested']);
    expect(() => reviewHunk(w.services, 's1', first, { verdict: 'approved' })).toThrow();
  });
});

describe('decideHunks', () => {
  const editOf = (decisions: readonly FileEditHunk['decision'][]): FileEditPart => ({
    type: 'file_edit',
    id: 'e',
    path: 'a.txt',
    action: 'modify',
    baseHash: null,
    hunks: decisions.map((decision, index) => ({
      index,
      decision,
      oldStart: index,
      oldLines: 1,
      newStart: index,
      newLines: 1,
      lines: [],
    })),
    status: 'pending',
    summary: '',
    resultHash: null,
  });
  const decision = fc.constantFrom('pending' as const, 'accepted' as const, 'rejected' as const);
  const decided = fc.constantFrom('accepted' as const, 'rejected' as const);

  it('names win, the rest fills only what waits, and the edit waits while any hunk does', () => {
    fc.assert(
      fc.property(
        fc.array(decision, { minLength: 1, maxLength: 8 }),
        fc.dictionary(fc.integer({ min: 0, max: 7 }).map(String), decided),
        fc.option(decided, { nil: undefined }),
        (before, namedRecord, rest) => {
          const named = new Map(Object.entries(namedRecord).map(([index, value]) => [Number(index), value]));
          const after = decideHunks(editOf(before), named, rest);
          after.hunks.forEach((hunk, index) => {
            const expected = named.get(index) ?? (before[index] === 'pending' ? (rest ?? 'pending') : before[index]);
            expect(hunk.decision).toBe(expected);
          });
          const decisions = after.hunks.map((hunk) => hunk.decision);
          expect(after.status).toBe(
            decisions.includes('pending') ? 'pending' : decisions.includes('accepted') ? 'applied' : 'rejected',
          );
        },
      ),
    );
  });
});
