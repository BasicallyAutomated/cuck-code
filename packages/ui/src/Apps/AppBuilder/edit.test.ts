import { describe, expect, it } from 'vitest';
import type { AppBlock, BlockAppDocument } from '../../../../../src/api/contract/index.ts';
import {
  blockAtPath,
  blockPaths,
  duplicateBlock,
  findBlock,
  freshBlockId,
  insertBlock,
  moveBlock,
  removeBlock,
  replaceBlock,
  withProperty,
} from './edit.ts';
import { HISTORY_LIMIT, historyReducer } from './history.ts';

const text = (id: string): AppBlock => ({ id, type: 'text', text: id });

const DOC: BlockAppDocument = {
  schemaVersion: 1,
  kind: 'blocks',
  blocks: [
    text('a'),
    { id: 'g', type: 'grid', columns: 2, children: [text('b'), text('c')] },
    { id: 't', type: 'tabs', tabs: [{ id: 'one', label: 'One', children: [text('d')] }] },
  ],
};

const ids = (document: BlockAppDocument): string[] => [...blockPaths(document).keys()];

describe('app builder edits', () => {
  it("each block's path is the validator's, and an issue path finds the deepest block", () => {
    expect(Object.fromEntries(blockPaths(DOC))).toEqual({
      a: 'blocks[0]',
      g: 'blocks[1]',
      b: 'blocks[1].children[0]',
      c: 'blocks[1].children[1]',
      t: 'blocks[2]',
      d: 'blocks[2].tabs[0].children[0]',
    });
    expect(blockAtPath(DOC, 'blocks[1].children[1].text')).toBe('c');
    expect(blockAtPath(DOC, 'blocks[1].columns')).toBe('g');
    expect(blockAtPath(DOC, 'collections[0].id')).toBeNull();
  });

  it('inserts after a block, inside a container (a tabs block: its first tab), or at the end', () => {
    expect(ids(insertBlock(DOC, text('x'), { afterId: 'b' }))).toEqual(['a', 'g', 'b', 'x', 'c', 't', 'd']);
    expect(ids(insertBlock(DOC, text('x'), { intoId: 'g' }))).toEqual(['a', 'g', 'b', 'c', 'x', 't', 'd']);
    expect(ids(insertBlock(DOC, text('x'), { intoId: 't' }))).toEqual(['a', 'g', 'b', 'c', 't', 'd', 'x']);
    expect(ids(insertBlock(DOC, text('x')))).toEqual(['a', 'g', 'b', 'c', 't', 'd', 'x']);
  });

  it('replaces, removes (with what it holds) and moves within its siblings', () => {
    expect(findBlock(replaceBlock(DOC, 'c', { id: 'c', type: 'text', text: 'new' }), 'c')).toMatchObject({
      text: 'new',
    });
    expect(ids(removeBlock(DOC, 'g'))).toEqual(['a', 't', 'd']);
    expect(ids(moveBlock(DOC, 'c', -1))).toEqual(['a', 'g', 'c', 'b', 't', 'd']);
    expect(moveBlock(DOC, 'a', -1).blocks).toEqual(DOC.blocks);
  });

  it('duplicates a block and everything inside with fresh ids, right after it', () => {
    const { document, copyId } = duplicateBlock(DOC, 'g');
    expect(copyId).toBe('grid-1');
    expect(ids(document)).toEqual(['a', 'g', 'b', 'c', 'grid-1', 'text-1', 'text-2', 't', 'd']);
    expect(new Set(ids(document)).size).toBe(ids(document).length);
    expect(freshBlockId(document, 'text')).toBe('text-3');
  });

  it('sets or removes one property', () => {
    expect(withProperty(text('a'), 'tone', 'muted')).toEqual({ id: 'a', type: 'text', text: 'a', tone: 'muted' });
    expect(withProperty({ id: 'a', type: 'text', text: 'a', tone: 'muted' }, 'tone', undefined)).toEqual(text('a'));
  });
});

describe('app builder history', () => {
  const start = { past: [], present: DOC, future: [] } as const;
  const changed = removeBlock(DOC, 'a');

  it('a set is one step; undo and redo walk the steps; a set after an undo drops what was undone', () => {
    const one = historyReducer(start, { kind: 'set', document: changed });
    expect(one.present).toBe(changed);
    const undone = historyReducer(one, { kind: 'undo' });
    expect(undone.present).toBe(DOC);
    expect(historyReducer(undone, { kind: 'redo' }).present).toBe(changed);
    const branched = historyReducer(undone, { kind: 'set', document: removeBlock(DOC, 'g') });
    expect(branched.future).toEqual([]);
    expect(historyReducer(start, { kind: 'undo' })).toBe(start);
    expect(historyReducer(start, { kind: 'set', document: DOC })).toBe(start);
  });

  it(`keeps the last ${String(HISTORY_LIMIT)} steps, and reset starts over`, () => {
    let state: Parameters<typeof historyReducer>[0] = start;
    for (let index = 0; index < HISTORY_LIMIT + 10; index += 1) {
      state = historyReducer(state, { kind: 'set', document: { ...DOC, blocks: [text(`x${String(index)}`)] } });
    }
    expect(state.past).toHaveLength(HISTORY_LIMIT);
    expect(historyReducer(state, { kind: 'reset', document: DOC })).toEqual(start);
  });
});
