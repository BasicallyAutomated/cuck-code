/**
 * The Automations panel's mock fragment: serves the variants in src/mocks/automations.mock.ts and keeps each change, so
 * the panel reads it back: a new trigger joins the list (a webhook one with its address), a deleted one leaves it, and
 * resuming a waiting run makes it `resumed` (a budget change replaces its cap).
 */
import type { CodeAutomations, CodeTrigger, QueuedRun, automationsApi } from '../../contract/index.ts';
import { createAutomationsMocks, hookPathOf } from '../../../mocks/automations.mock.ts';
import { codeApi } from '../../contract/code.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createAutomationsMock: MockFeature<typeof automationsApi> = (mock) => {
  const data = mock.data.endpoints;
  const added: CodeTrigger[] = [];
  const deleted = new Set<string>();
  const resumed = new Map<string, QueuedRun>();
  const view = (all: CodeAutomations, projectId: string): CodeAutomations => ({
    ...all,
    triggers: [...all.triggers, ...added].filter(
      (trigger) => trigger.projectId === projectId && !deleted.has(trigger.id),
    ),
    runs: all.runs.filter((run) => run.projectId === projectId).map((run) => resumed.get(run.id) ?? run),
  });
  /** An unknown code project answers not_found, like the server (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  return {
    getCodeAutomations: ({ path }, ctx) => {
      const variants = data.getCodeAutomations;
      return mock.query('getCodeAutomations', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return view(mode === 'empty' ? variants.empty : variants.populated, path.projectId);
      });
    },
    createCodeTrigger: ({ path, body }, ctx) => {
      const variants = data.createCodeTrigger;
      return mock.mutation('createCodeTrigger', null, ctx, variants, () => {
        projectOf(path.projectId);
        const id = mock.newId();
        const trigger: CodeTrigger = {
          id,
          projectId: path.projectId,
          name: body.name,
          enabled: true,
          source: body.source,
          action: body.action,
          secretPreview: variants.success.secret.slice(-4),
          healthy: null,
          lastFiredAt: null,
          createdAt: mock.iso(),
        };
        added.push(trigger);
        return {
          trigger,
          secret: variants.success.secret,
          hookUrl: body.source.kind === 'webhook' ? hookPathOf(id) : null,
        };
      });
    },
    deleteCodeTrigger: ({ path }, ctx) => {
      const variants = data.deleteCodeTrigger;
      return mock.mutation('deleteCodeTrigger', null, ctx, variants, () => {
        deleted.add(path.triggerId);
        return null;
      });
    },
    resumeQueuedRun: ({ path }, ctx) => {
      const variants = data.resumeQueuedRun;
      return mock.mutation('resumeQueuedRun', null, ctx, variants, () => {
        const run = data.getCodeAutomations.populated.runs.find((candidate) => candidate.id === path.runId);
        if (run?.state !== 'parked' || resumed.has(run.id)) throw new ApiFailure(variants.error.error);
        const next: QueuedRun = { ...run, state: 'resumed', parked: null, updatedAt: mock.iso() };
        resumed.set(run.id, next);
        return next;
      });
    },
    // @gen:handlers
  };
};

/** Automations' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const automationsMockFragment: MockFragment<typeof automationsApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createAutomationsMocks,
  handlers: createAutomationsMock,
};
