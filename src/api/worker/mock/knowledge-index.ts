/**
 * A project's index and systems' mock fragment: serves src/mocks/knowledge-index.mock.ts and keeps each system change,
 * so the list reads it back. Only the code mock's sample project exists (any other id is `not_found`, as on the
 * server). A search whose words match no sample hit answers the empty search (with its report), never an error.
 */
import type { KnowledgeSystem, knowledgeIndexApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import {
  createKnowledgeIndexMocks,
  EMPTY_KNOWLEDGE_SEARCH,
  KNOWLEDGE_INDEX_ERRORS,
  knowledgeRuleIdFor,
  knowledgeSystemIdFor,
} from '../../../mocks/knowledge-index.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The route segment that asks to create a system (`saveKnowledgeSystem`'s `systemId`). */
const SYSTEM_ROUTE = { newSystem: 'new' } as const;

export const createKnowledgeIndexMock: MockFeature<typeof knowledgeIndexApi> = (mock) => {
  const data = mock.data.endpoints;
  const lists = new Map<string, readonly KnowledgeSystem[]>();
  const systemsOf = (projectId: string, mode: 'serve' | 'empty' = 'serve'): readonly KnowledgeSystem[] => {
    mock.code?.requireProject(projectId);
    return (
      lists.get(projectId) ??
      (mode === 'empty' ? data.listKnowledgeSystems.empty : data.listKnowledgeSystems.populated).systems
    );
  };
  const change = (projectId: string, systemId: string, patch: Partial<KnowledgeSystem>): KnowledgeSystem => {
    const before = systemsOf(projectId);
    const found = before.find((system) => system.id === systemId);
    if (found === undefined) throw new ApiFailure(KNOWLEDGE_INDEX_ERRORS.systemNotFound.error);
    const next = { ...found, ...patch };
    lists.set(
      projectId,
      before.map((system) => (system.id === systemId ? next : system)),
    );
    return next;
  };
  const words = (text: string) =>
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2);
  return {
    getKnowledgeIndex: ({ path }, ctx) =>
      mock.query('getKnowledgeIndex', path.projectId, null, ctx, data.getKnowledgeIndex, (mode) => {
        mock.code?.requireProject(path.projectId);
        const variant: 'empty' | 'populated' = mode === 'empty' ? 'empty' : 'populated';
        return { ...data.getKnowledgeIndex[variant], projectId: path.projectId };
      }),
    reindexKnowledge: ({ path }, ctx) =>
      mock.mutation('reindexKnowledge', null, ctx, data.reindexKnowledge, () => {
        mock.code?.requireProject(path.projectId);
        return { ...data.reindexKnowledge.success, projectId: path.projectId };
      }),
    approveKnowledgeEmbedding: ({ path }, ctx) =>
      mock.mutation('approveKnowledgeEmbedding', null, ctx, data.approveKnowledgeEmbedding, () => {
        mock.code?.requireProject(path.projectId);
        return { ...data.approveKnowledgeEmbedding.success, projectId: path.projectId };
      }),
    searchKnowledgeIndex: ({ path, body }, ctx) =>
      mock.mutation('searchKnowledgeIndex', null, ctx, data.searchKnowledgeIndex, () => {
        mock.code?.requireProject(path.projectId);
        const asked = new Set(words(body.query));
        const result = data.searchKnowledgeIndex.success;
        const hits = result.hits
          .filter((hit) => words(`${hit.snippet} ${hit.path ?? ''}`).some((word) => asked.has(word)))
          .slice(0, body.limit ?? 6);
        return hits.length === 0 ? EMPTY_KNOWLEDGE_SEARCH : { ...result, hits };
      }),
    listKnowledgeSystems: ({ path }, ctx) =>
      mock.query('listKnowledgeSystems', path.projectId, null, ctx, data.listKnowledgeSystems, (mode) => ({
        ...data.listKnowledgeSystems.populated,
        projectId: path.projectId,
        systems: systemsOf(path.projectId, mode),
      })),
    saveKnowledgeSystem: ({ path, body }, ctx) =>
      mock.mutation('saveKnowledgeSystem', null, ctx, data.saveKnowledgeSystem, () => {
        mock.code?.requireProject(path.projectId);
        if (
          path.systemId !== SYSTEM_ROUTE.newSystem &&
          !systemsOf(path.projectId).some((s) => s.id === path.systemId)
        ) {
          throw new ApiFailure(KNOWLEDGE_INDEX_ERRORS.systemNotFound.error);
        }
        const fields = {
          key: body.key,
          name: body.name,
          description: body.description,
          kind: body.kind,
          parentId: body.parentId,
          aliases: body.aliases,
          rules: body.rules.map((rule, index) => ({
            ...rule,
            id: knowledgeRuleIdFor(index),
            source: 'person' as const,
          })),
        };
        if (path.systemId !== SYSTEM_ROUTE.newSystem) return change(path.projectId, path.systemId, fields);
        const system: KnowledgeSystem = {
          ...fields,
          id: knowledgeSystemIdFor(body.key),
          areaId: null,
          status: 'confirmed',
          source: 'person',
          counts: { files: 0, symbols: 0, chunks: 0 },
        };
        lists.set(
          path.projectId,
          [...systemsOf(path.projectId).filter((s) => s.key !== body.key), system].sort((a, b) =>
            a.key.localeCompare(b.key),
          ),
        );
        return system;
      }),
    setKnowledgeSystemStatus: ({ path, body }, ctx) =>
      mock.mutation('setKnowledgeSystemStatus', null, ctx, data.setKnowledgeSystemStatus, () =>
        change(path.projectId, path.systemId, { status: body.status }),
      ),
    mergeKnowledgeSystems: ({ path, body }, ctx) =>
      mock.mutation('mergeKnowledgeSystems', null, ctx, data.mergeKnowledgeSystems, () => {
        const before = systemsOf(path.projectId);
        const into = before.find((system) => system.id === body.into);
        if (into === undefined) throw new ApiFailure(KNOWLEDGE_INDEX_ERRORS.systemNotFound.error);
        const from = new Set(body.from);
        const folded = before.filter((system) => from.has(system.id));
        const merged: KnowledgeSystem = {
          ...into,
          aliases: [...into.aliases, ...folded.flatMap((system) => [system.key, ...system.aliases])],
          rules: [...into.rules, ...folded.flatMap((system) => system.rules)],
        };
        lists.set(
          path.projectId,
          before.filter((system) => !from.has(system.id)).map((system) => (system.id === into.id ? merged : system)),
        );
        return merged;
      }),
    deleteKnowledgeSystem: ({ path }, ctx) =>
      mock.mutation('deleteKnowledgeSystem', null, ctx, data.deleteKnowledgeSystem, () => {
        const before = systemsOf(path.projectId);
        if (!before.some((system) => system.id === path.systemId)) {
          throw new ApiFailure(KNOWLEDGE_INDEX_ERRORS.systemNotFound.error);
        }
        lists.set(
          path.projectId,
          before.filter((system) => system.id !== path.systemId),
        );
        return { id: path.systemId };
      }),
    getKnowledgeItemSystems: ({ path, query }, ctx) =>
      mock.query('getKnowledgeItemSystems', path.projectId, query, ctx, data.getKnowledgeItemSystems, (mode) => {
        mock.code?.requireProject(path.projectId);
        const variant: 'empty' | 'populated' = mode === 'empty' ? 'empty' : 'populated';
        return { ...data.getKnowledgeItemSystems[variant], path: query.path };
      }),
    setKnowledgeItemSystems: ({ path, body }, ctx) =>
      mock.mutation('setKnowledgeItemSystems', null, ctx, data.setKnowledgeItemSystems, () => {
        mock.code?.requireProject(path.projectId);
        const before = data.setKnowledgeItemSystems.success.systems.filter(
          (system) => !body.remove.includes(system.key),
        );
        const added = body.add
          .filter((key) => !before.some((system) => system.key === key))
          .map((key) => ({ key, role: 'touches' as const, source: 'person' as const, confidence: 1, evidence: null }));
        return { path: body.path, systems: [...before, ...added] };
      }),
    detectKnowledgeSystems: ({ path }, ctx) =>
      mock.mutation('detectKnowledgeSystems', null, ctx, data.detectKnowledgeSystems, () => ({
        added: data.detectKnowledgeSystems.success.added,
        systems: systemsOf(path.projectId),
      })),
  };
};

export const knowledgeIndexMockFragment: MockFragment<typeof knowledgeIndexApi> = {
  needs: [codeApi],
  data: createKnowledgeIndexMocks,
  handlers: createKnowledgeIndexMock,
};
