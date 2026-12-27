/** A review's two versions, rebuilt from the file now and the hunks (src/features/code/state/diff.ts). */
import { describe, expect, it } from 'vitest';
import type { FileEditPart } from '../../../../src/api/contract/index.ts';
import { changeVersions, editVersions, invertHunks } from '../../../../src/features/code/state/diff.ts';
import { diffHunks } from '../../../../packages/tool-host/src/lib/diff.ts';

const BEFORE = 'one\ntwo\nthree\n';
const AFTER = 'one\nTWO\nthree\nfour\n';

const edit = (status: FileEditPart['status']): FileEditPart => ({
  type: 'file_edit',
  id: 'e',
  path: 'a.txt',
  action: 'modify',
  baseHash: null,
  hunks: diffHunks(BEFORE, AFTER).map((hunk, index) => ({
    ...hunk,
    index,
    decision: status === 'applied' ? 'accepted' : 'pending',
  })),
  status,
  summary: '',
  resultHash: null,
});

describe('review versions', () => {
  it('a pending edit: the file is the original, the hunks give the proposal', () => {
    expect(editVersions(edit('pending'), BEFORE)).toEqual({ original: BEFORE, modified: AFTER });
  });

  it('an applied edit: the file is the result, the hunks undone give the original', () => {
    expect(editVersions(edit('applied'), AFTER)).toEqual({ original: BEFORE, modified: AFTER });
  });

  it('a working-tree change undoes git’s hunks; inverting twice is the identity', () => {
    const hunks = diffHunks(BEFORE, AFTER);
    expect(changeVersions(hunks, AFTER)).toEqual({ original: BEFORE, modified: AFTER });
    expect(invertHunks(invertHunks(hunks))).toEqual(hunks);
  });

  it('hunks that no longer fit the file show the file on both sides', () => {
    expect(editVersions(edit('pending'), 'something else\n')).toEqual({
      original: 'something else\n',
      modified: 'something else\n',
    });
  });
});
