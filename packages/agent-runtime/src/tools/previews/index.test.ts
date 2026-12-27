import { describe, expect, it } from 'vitest';
import { fakePorts, scriptedModel } from '../../testing/index.ts';
import type { AgentToolContext, AnyAgentTool } from '../types.ts';
import { createPreviewToolSet, toolset, type PageSummary, type PreviewAccess } from './index.ts';

const PAGE: PageSummary = { pageId: 'p'.repeat(36), name: 'Game', currentVersion: 2, share: 'private', versions: [] };

function tools(access: PreviewAccess): Map<string, AnyAgentTool> {
  const ports = fakePorts({ model: scriptedModel([]) });
  const set = createPreviewToolSet(access).create({ ports, jsonSchemaOf: () => ({}) });
  return new Map(set.map((tool) => [tool.name, tool]));
}

const context = {
  session: { projectId: 'proj-1', id: 's1' },
  signal: new AbortController().signal,
} as unknown as AgentToolContext;

describe('the previews tools', () => {
  it('registers none without a host', () => {
    expect(toolset.create({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) })).toEqual([]);
  });

  it('acts on the session’s own project; only list_builds is a read', async () => {
    const calls: string[] = [];
    const set = tools({
      openPreview: (projectId) => {
        calls.push(`open ${projectId}`);
        return Promise.resolve({ ok: true, value: { url: '/pv/x/c/t/', expiresAt: 'later' } });
      },
      publishBuild: (projectId, input) => {
        calls.push(`publish ${projectId} ${input.dir} ${String(input.pageId)} ${input.name}`);
        return Promise.resolve({ ok: true, value: PAGE });
      },
      listBuilds: (projectId) => {
        calls.push(`list ${projectId}`);
        return Promise.resolve({ ok: true, value: [PAGE] });
      },
    });
    expect([...set.keys()].sort()).toEqual(['list_builds', 'open_preview', 'publish_build']);
    expect(set.get('list_builds')?.readOnly).toBe(true);
    expect(set.get('open_preview')?.readOnly).toBe(false);
    expect(set.get('publish_build')?.readOnly).toBe(false);
    expect(await set.get('open_preview')?.execute(context, {})).toEqual({
      ok: true,
      value: { url: '/pv/x/c/t/', expiresAt: 'later' },
    });
    expect(await set.get('publish_build')?.execute(context, { dir: 'dist' })).toEqual({ ok: true, value: PAGE });
    expect(await set.get('list_builds')?.execute(context, {})).toEqual({ ok: true, value: { pages: [PAGE] } });
    expect(calls).toEqual(['open proj-1', 'publish proj-1 dist null dist', 'list proj-1']);
  });

  it('passes a refusal on with its reason (a limit, a service build), never as an empty answer', async () => {
    const refused = {
      ok: false,
      reason: 'refused',
      message: 'This would take your project storage past its limit.',
    } as const;
    const set = tools({
      openPreview: () => Promise.resolve({ ok: false, reason: 'gap', message: 'No preview is set up.' }),
      publishBuild: () => Promise.resolve(refused),
      listBuilds: () => Promise.resolve({ ok: false, reason: 'failed', message: 'down' }),
    });
    expect(await set.get('publish_build')?.execute(context, { dir: 'dist' })).toEqual(refused);
    expect(await set.get('open_preview')?.execute(context, {})).toEqual({
      ok: false,
      reason: 'gap',
      message: 'No preview is set up.',
    });
  });

  it('validates its input', async () => {
    const set = tools({
      openPreview: () => Promise.reject(new Error('unused')),
      publishBuild: () => Promise.reject(new Error('unused')),
      listBuilds: () => Promise.reject(new Error('unused')),
    });
    const publish = set.get('publish_build');
    const bad = await publish?.input['~standard'].validate({ dir: '' });
    expect(bad !== undefined && 'issues' in bad && bad.issues !== undefined).toBe(true);
    const good = await publish?.input['~standard'].validate({ dir: 'dist', note: 'v2' });
    expect(good !== undefined && !('issues' in good && good.issues !== undefined)).toBe(true);
  });

  it('offers propose_choices only where the host can take a choice, and parks the turn after it', async () => {
    const base: PreviewAccess = {
      openPreview: () => Promise.reject(new Error('unused')),
      publishBuild: () => Promise.reject(new Error('unused')),
      listBuilds: () => Promise.reject(new Error('unused')),
    };
    expect(tools(base).has('propose_choices')).toBe(false);
    const calls: string[] = [];
    const set = tools({
      ...base,
      proposeChoices: (projectId, sessionId, input) => {
        calls.push(`${projectId} ${sessionId} ${input.options.join('|')} ${input.pageIds.join('|')}`);
        return Promise.resolve({ ok: true, value: { choiceId: 'c-1', link: '/code?choices=c-1' } });
      },
    });
    const tool = set.get('propose_choices');
    expect(tool?.readOnly).toBe(false);
    const result = await tool?.execute(context, { question: 'Which?', options: ['A', 'B'], pageIds: ['', 'page-b'] });
    expect(result).toMatchObject({ ok: true, value: { parked: true, choiceId: 'c-1', link: '/code?choices=c-1' } });
    expect(calls).toEqual(['proj-1 s1 A|B |page-b']);
    const noQuestion = await tool?.input['~standard'].validate({ options: ['A', 'B'] });
    expect(noQuestion !== undefined && 'issues' in noQuestion).toBe(true);
  });
});
