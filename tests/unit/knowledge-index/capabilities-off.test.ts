/**
 * `CAPABILITIES.knowledge` switched off (config/capabilities.ts): each switch's read sites in
 * server/features/knowledge-bases do nothing and touch nothing.
 *
 *  - codeIndex off: no index job is queued (the handlers return before any work), a transfer queues none, and the
 *    search, status and re-index entry points answer `unavailable`.
 *  - systems off: a search's `systems` are dropped, and the tag-systems job never reaches the systems lane.
 *  - rerank off: no search asks for a rerank stage, whatever the request says.
 *
 * The services handed in throw on every read, so any work done while off fails the test.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    knowledge: { codeIndex: false, systems: false, rerank: false },
  }),
);

const tagSystemsJob = vi.fn(() => Promise.resolve());
vi.mock('../../../server/features/knowledge-bases/systems-hook.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  tagSystemsJob,
}));

const { CAPABILITIES } = await import('../../../config/capabilities.ts');
const { queueIndex, queueEmbed, knowledgeJobs, runReindexAll, INDEX_JOB, EMBED_JOB } =
  await import('../../../server/features/knowledge-bases/index/jobs.ts');
const { indexProjectKnowledge } = await import('../../../server/features/claude-transfer/knowledge.ts');
const { projectIndexStatus, reindexProject, searchProject, scopedSystems, wantsRerank } =
  await import('../../../server/features/knowledge-bases/service.ts');
const { knowledgeBasesModule } = await import('../../../server/features/knowledge-bases/module.ts');
const { TAG_SYSTEMS_JOB } = await import('../../../server/features/knowledge-bases/systems-hook.ts');

/** Services whose every property access throws: a read site that does any work while off fails here. */
const untouchable = new Proxy(
  {},
  {
    get(_target, key) {
      if (key === 'then') return undefined;
      throw new Error(`touched services.${String(key)} while the switch is off`);
    },
  },
) as never;
const principal = { userId: 'u', org: null } as never;

describe('knowledge switches off', () => {
  it('pins them off', () => {
    expect(CAPABILITIES.knowledge).toEqual({ codeIndex: false, systems: false, rerank: false });
  });

  it('codeIndex: nothing is queued or run, and the endpoints are unavailable', async () => {
    await expect(queueIndex(untouchable, 'b', 'changed')).resolves.toBeUndefined();
    await expect(queueEmbed(untouchable, 'b')).resolves.toBeUndefined();
    await expect(runReindexAll(untouchable)).resolves.toEqual({ projects: 0 });
    const jobs = knowledgeJobs(untouchable);
    await expect(jobs[INDEX_JOB]({ baseId: 'b', mode: 'changed' })).resolves.toBeUndefined();
    await expect(jobs[EMBED_JOB]({ baseId: 'b' }, { signal: new AbortController().signal })).resolves.toBeUndefined();
    await expect(
      indexProjectKnowledge(untouchable, { orgId: 'o', userId: 'u', projectId: 'p', projectName: 'P' }),
    ).resolves.toMatchObject({ queued: false, knowledgeBaseId: null });
    for (const call of [
      () => projectIndexStatus(untouchable, principal, 'p'),
      () => reindexProject(untouchable, principal, 'p', 'changed'),
      () => searchProject(untouchable, principal, 'p', { query: 'x' }),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'unavailable' });
    }
  });

  it('systems: a search ignores its systems, and the tag job never runs', async () => {
    expect(scopedSystems({ systems: ['launchsite'] })).toBeUndefined();
    const jobs =
      typeof knowledgeBasesModule.jobs === 'function'
        ? knowledgeBasesModule.jobs(untouchable)
        : knowledgeBasesModule.jobs;
    await jobs?.[TAG_SYSTEMS_JOB]?.({ baseId: 'b', fileIds: null }, {} as never);
    expect(tagSystemsJob).not.toHaveBeenCalled();
  });

  it('rerank: no search asks for a stage', () => {
    expect(wantsRerank({})).toBe(false);
    expect(wantsRerank({ rerank: true })).toBe(false);
  });
});
