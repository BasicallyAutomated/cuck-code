/**
 * The Extensions panel's mock fragment: skills, hooks and the tool library kept in memory, so the panel reads its own
 * changes back. It honours the rules a screen shows: an imported hook cannot be turned on unreviewed, a review names
 * the command it read, and promoting a name again adds a version.
 */
import type { CodeHook, CodeSkill, extensionsApi, LibraryTool, WrittenToolCandidate } from '../../contract/index.ts';
import { createExtensionsMocks, MOCK_REVIEWER } from '../../../mocks/extensions.mock.ts';
import { codeApi } from '../../contract/code.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createExtensionsMock: MockFeature<typeof extensionsApi> = (mock) => {
  const data = mock.data.endpoints;
  const skills = new Map<string, CodeSkill>(data.listCodeSkills.populated.skills.map((skill) => [skill.id, skill]));
  const hooks = new Map<string, CodeHook>(data.listCodeHooks.populated.hooks.map((hook) => [hook.id, hook]));
  const tools: LibraryTool[] = [...data.getToolLibrary.populated.tools];
  let candidates: readonly WrittenToolCandidate[] = data.getToolLibrary.populated.candidates;
  /** An unknown code project answers not_found, like the server (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const refuse = (variant: { readonly error: { readonly error: ConstructorParameters<typeof ApiFailure>[0] } }) => {
    throw new ApiFailure(variant.error.error);
  };

  return {
    listCodeSkills: ({ path }, ctx) => {
      const variants = data.listCodeSkills;
      return mock.query('listCodeSkills', undefined, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : { ...variants.populated, skills: [...skills.values()] };
      });
    },
    saveCodeSkill: ({ path, body }, ctx) => {
      const variants = data.saveCodeSkill;
      return mock.mutation('saveCodeSkill', { level: body.level, name: body.name }, ctx, variants, () => {
        projectOf(path.projectId);
        if (!data.listCodeSkills.populated.canWrite[body.level]) return refuse(variants);
        const held = [...skills.values()].find((skill) => skill.level === body.level && skill.name === body.name);
        const skill: CodeSkill = {
          id: held?.id ?? mock.newId(),
          level: body.level,
          name: body.name,
          description: body.description,
          body: body.body,
          argumentHint: body.argumentHint ?? null,
          allowedTools: body.allowedTools ?? [],
          disableModelInvocation: body.disableModelInvocation ?? false,
          userInvocable: body.userInvocable ?? true,
          version: (held?.version ?? 0) + 1,
          source: 'manual',
          updatedAt: mock.iso(),
        };
        skills.set(skill.id, skill);
        return skill;
      });
    },
    importCodeSkill: ({ path, body }, ctx) => {
      const variants = data.importCodeSkill;
      return mock.mutation('importCodeSkill', { level: body.level }, ctx, variants, () => {
        projectOf(path.projectId);
        if (!body.skillMd.startsWith('---')) return refuse(variants);
        const skill: CodeSkill = { ...variants.success, id: mock.newId(), level: body.level, updatedAt: mock.iso() };
        skills.set(skill.id, skill);
        return skill;
      });
    },
    deleteCodeSkill: ({ path }, ctx) => {
      const variants = data.deleteCodeSkill;
      return mock.mutation('deleteCodeSkill', null, ctx, variants, () => {
        projectOf(path.projectId);
        if (!skills.delete(path.skillId)) return refuse(variants);
        return { id: path.skillId, deleted: true as const };
      });
    },
    listCodeHooks: ({ path }, ctx) => {
      const variants = data.listCodeHooks;
      return mock.query('listCodeHooks', undefined, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : { ...variants.populated, hooks: [...hooks.values()] };
      });
    },
    createCodeHook: ({ path, body }, ctx) => {
      const variants = data.createCodeHook;
      return mock.mutation('createCodeHook', { event: body.event }, ctx, variants, () => {
        projectOf(path.projectId);
        const hook: CodeHook = {
          ...variants.success,
          ...body,
          id: mock.newId(),
          source: 'manual',
          importedFrom: null,
          reviewedAt: mock.iso(),
          updatedAt: mock.iso(),
        };
        hooks.set(hook.id, hook);
        return hook;
      });
    },
    updateCodeHook: ({ path, body }, ctx) => {
      const variants = data.updateCodeHook;
      return mock.mutation('updateCodeHook', { enabled: body.enabled ?? null }, ctx, variants, () => {
        projectOf(path.projectId);
        const current = hooks.get(path.hookId);
        if (current === undefined) return refuse(data.deleteCodeHook);
        const changesCode = body.command !== undefined || body.matcher !== undefined || body.event !== undefined;
        if (body.enabled === true && current.reviewedAt === null && !changesCode) return refuse(variants);
        const updated: CodeHook = {
          ...current,
          ...body,
          ...(changesCode ? { reviewedBy: MOCK_REVIEWER, reviewedAt: mock.iso() } : {}),
          updatedAt: mock.iso(),
        };
        hooks.set(updated.id, updated);
        return updated;
      });
    },
    reviewCodeHook: ({ path, body }, ctx) => {
      const variants = data.reviewCodeHook;
      return mock.mutation('reviewCodeHook', { enable: body.enable }, ctx, variants, () => {
        projectOf(path.projectId);
        const current = hooks.get(path.hookId);
        if (current === undefined) return refuse(data.deleteCodeHook);
        if (current.commandSha256 !== body.commandSha256) return refuse(variants);
        const reviewed: CodeHook = {
          ...current,
          enabled: body.enable,
          reviewedBy: MOCK_REVIEWER,
          reviewedAt: mock.iso(),
        };
        hooks.set(reviewed.id, reviewed);
        return reviewed;
      });
    },
    importCodeHooks: ({ path }, ctx) => {
      const variants = data.importCodeHooks;
      return mock.mutation('importCodeHooks', null, ctx, variants, () => {
        projectOf(path.projectId);
        const hook = data.listCodeHooks.populated.hooks.find((candidate) => candidate.source === 'import');
        if (hook !== undefined) hooks.set(hook.id, hook);
        return { ...variants.success, hooks: [...hooks.values()] };
      });
    },
    deleteCodeHook: ({ path }, ctx) => {
      const variants = data.deleteCodeHook;
      return mock.mutation('deleteCodeHook', null, ctx, variants, () => {
        projectOf(path.projectId);
        if (!hooks.delete(path.hookId)) return refuse(variants);
        return { id: path.hookId, deleted: true as const };
      });
    },
    getToolLibrary: ({ path }, ctx) => {
      const variants = data.getToolLibrary;
      return mock.query('getToolLibrary', undefined, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : { ...variants.populated, tools: [...tools], candidates };
      });
    },
    promoteWrittenTool: ({ path, body }, ctx) => {
      const variants = data.promoteWrittenTool;
      return mock.mutation('promoteWrittenTool', { name: body.name, scope: body.scope }, ctx, variants, () => {
        projectOf(path.projectId);
        const candidate = candidates.find((c) => c.sessionId === body.sessionId && c.name === body.name);
        if (candidate?.scriptSha256 !== body.scriptSha256) return refuse(variants);
        const previous = tools.filter((tool) => tool.name === body.name && tool.scope === body.scope);
        const tool: LibraryTool = {
          ...candidate,
          id: mock.newId(),
          scope: body.scope,
          version: previous.length + 1,
          reviewedBy: MOCK_REVIEWER,
          reviewNote: body.reviewNote,
          promotedFromSession: candidate.sessionId,
          createdAt: mock.iso(),
        };
        tools.unshift(tool);
        candidates = candidates.filter((c) => c !== candidate);
        return tool;
      });
    },
    // @gen:handlers
  };
};

/** The Extensions panel's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const extensionsMockFragment: MockFragment<typeof extensionsApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createExtensionsMocks,
  handlers: createExtensionsMock,
};
