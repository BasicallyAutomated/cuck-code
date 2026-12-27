/**
 * The Done panel's mock fragment: serves the variants in src/mocks/done-definitions.mock.ts (it holds no data itself)
 * and keeps each change, so the panel reads it back: a save is a new version (a stale `baseVersion` is refused with
 * the variant's conflict), accepting the draft makes it the current version, dropping it removes it.
 */
import type { CodeDoneView, DoneDefinition, doneDefinitionsApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createDoneDefinitionsMocks, MOCK_DONE_EDITOR } from '../../../mocks/done-definitions.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createDoneDefinitionsMock: MockFeature<typeof doneDefinitionsApi> = (mock) => {
  const data = mock.data.endpoints;
  let changed: CodeDoneView | null = null;
  const current = (projectId: string): CodeDoneView => {
    mock.code?.requireProject(projectId);
    return changed ?? { ...data.getCodeDoneDefinition.populated, projectId };
  };
  const save = (view: CodeDoneView, next: Omit<DoneDefinition, 'version' | 'updatedAt'>): CodeDoneView => {
    const version = (view.definition?.version ?? 0) + 1;
    const at = mock.iso();
    changed = {
      ...view,
      definition: { ...next, version, updatedAt: at },
      versions: [
        { version, source: next.source, updatedAt: at, updatedBy: next.source === 'person' ? MOCK_DONE_EDITOR : null },
        ...view.versions,
      ],
    };
    return changed;
  };
  return {
    getCodeDoneDefinition: ({ path }, ctx) => {
      const variants = data.getCodeDoneDefinition;
      return mock.query('getCodeDoneDefinition', path.projectId, null, ctx, variants, (mode) => {
        const view = current(path.projectId);
        return mode === 'empty' && changed === null ? { ...variants.empty, projectId: path.projectId } : view;
      });
    },
    updateCodeDoneDefinition: ({ path, body }, ctx) => {
      const variants = data.updateCodeDoneDefinition;
      return mock.mutation('updateCodeDoneDefinition', null, ctx, variants, () => {
        const view = current(path.projectId);
        if (body.baseVersion !== (view.definition?.version ?? null)) throw new ApiFailure(variants.error.error);
        return save(view, { ...body, projectId: path.projectId, source: 'person' });
      });
    },
    proposeCodeDoneDefinition: ({ path }, ctx) => {
      const variants = data.proposeCodeDoneDefinition;
      return mock.mutation('proposeCodeDoneDefinition', null, ctx, variants, () => {
        changed = { ...current(path.projectId), proposal: variants.success.proposal };
        return changed;
      });
    },
    acceptCodeDoneProposal: ({ path }, ctx) => {
      const variants = data.acceptCodeDoneProposal;
      return mock.mutation('acceptCodeDoneProposal', null, ctx, variants, () => {
        const view = current(path.projectId);
        if (view.proposal === null) throw new ApiFailure(variants.error.error);
        const { version: _version, updatedAt: _at, ...draft } = view.proposal.definition;
        return save({ ...view, proposal: null }, draft);
      });
    },
    dropCodeDoneProposal: ({ path }, ctx) => {
      const variants = data.dropCodeDoneProposal;
      return mock.mutation('dropCodeDoneProposal', null, ctx, variants, () => {
        const view = current(path.projectId);
        if (view.proposal === null) throw new ApiFailure(variants.error.error);
        changed = { ...view, proposal: null };
        return changed;
      });
    },
    // @gen:handlers
  };
};

/** The Done panel's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const doneDefinitionsMockFragment: MockFragment<typeof doneDefinitionsApi> = {
  needs: [codeApi],
  data: createDoneDefinitionsMocks,
  handlers: createDoneDefinitionsMock,
};
