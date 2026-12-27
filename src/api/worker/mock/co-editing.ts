/**
 * The Shared files panel's mock fragment: serves the variants in src/mocks/co-editing.mock.ts (it holds no data
 * itself). Read only, like the server: agents edit shared files through their tools, never through this API.
 */
import type { coEditingApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createCoEditingMocks, SAMPLE_SHARED_TEXT } from '../../../mocks/co-editing.mock.ts';
import { MOCK_PERSON } from '../../../mocks/person.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createCoEditingMock: MockFeature<typeof coEditingApi> = (mock) => {
  const data = mock.data.endpoints;
  // The viewer's own copy of the sample file: edits apply in order and are kept, so a sync reads them back.
  const sample = data.getCodeSharedFile.populated;
  let text = SAMPLE_SHARED_TEXT;
  let written = sample.writtenRevision;
  const ops: { revision: number; from: number; to: number; insert: string; author: string }[] = [];
  const base = sample.revision;
  const sampleOnly = (path: string): void => {
    if (path !== sample.path) throw new ApiFailure(data.syncCodeSharedFile.error.error);
  };
  return {
    listCodeSharedFiles: ({ path }, ctx) =>
      mock.query('listCodeSharedFiles', path.projectId, null, ctx, data.listCodeSharedFiles, (mode) => {
        mock.code?.requireProject(path.projectId);
        return mode === 'empty' ? data.listCodeSharedFiles.empty : data.listCodeSharedFiles.populated;
      }),
    getCodeSharedFile: ({ path, query }, ctx) =>
      mock.query('getCodeSharedFile', path.projectId, null, ctx, data.getCodeSharedFile, (mode) => {
        mock.code?.requireProject(path.projectId);
        const file = mode === 'empty' ? data.getCodeSharedFile.empty : data.getCodeSharedFile.populated;
        if (query.path !== file.path) throw new ApiFailure(data.getCodeSharedFile.error.error);
        return file;
      }),
    syncCodeSharedFile: ({ path, body }, ctx) =>
      mock.mutation('syncCodeSharedFile', body.path, ctx, data.syncCodeSharedFile, () => {
        mock.code?.requireProject(path.projectId);
        sampleOnly(body.path);
        const known = body.since !== null && body.since >= base;
        return {
          ...data.syncCodeSharedFile.success,
          revision: base + ops.length,
          writtenRevision: written,
          text: known ? null : text,
          ops: known ? ops.filter((op) => op.revision > (body.since ?? 0)) : [],
          you: MOCK_PERSON.id,
        };
      }),
    editCodeSharedFile: ({ path, body }, ctx) =>
      mock.mutation('editCodeSharedFile', body.path, ctx, data.editCodeSharedFile, () => {
        mock.code?.requireProject(path.projectId);
        sampleOnly(body.path);
        for (const edit of [...body.edits].sort((a, b) => b.from - a.from)) {
          text = `${text.slice(0, edit.from)}${edit.insert}${text.slice(edit.to)}`;
          ops.push({ revision: base + ops.length + 1, ...edit, author: MOCK_PERSON.id });
        }
        return { revision: base + ops.length, applied: body.edits.length };
      }),
    leaveCodeSharedFile: ({ path, body }, ctx) =>
      mock.mutation('leaveCodeSharedFile', body.path, ctx, data.leaveCodeSharedFile, () => {
        mock.code?.requireProject(path.projectId);
        return { path: body.path };
      }),
    writeCodeSharedFile: ({ path, body }, ctx) =>
      mock.mutation('writeCodeSharedFile', body.path, ctx, data.writeCodeSharedFile, () => {
        mock.code?.requireProject(path.projectId);
        sampleOnly(body.path);
        written = base + ops.length;
        return { revision: written };
      }),
    // @gen:handlers
  };
};

/** The Shared files panel's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const coEditingMockFragment: MockFragment<typeof coEditingApi> = {
  needs: [codeApi],
  data: createCoEditingMocks,
  handlers: createCoEditingMock,
};
