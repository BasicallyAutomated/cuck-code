/**
 * The `preview_server` tool (stop | restart the live preview's dev server): offered only where the host's access can
 * control it (the optional `controlLive`), it passes the action on and answers with the preview's state after the
 * call, and a refusal comes back with its reason — never as an empty answer. New tests beside the folder's existing
 * ones; the existing set (open_preview, publish_build, list_builds, propose_choices) is untouched.
 */
import { describe, expect, it } from 'vitest';
import { fakePorts, scriptedModel } from '../../testing/index.ts';
import type { AgentToolContext, AnyAgentTool } from '../types.ts';
import { createPreviewToolSet, type PreviewAccess } from './index.ts';

function tools(access: PreviewAccess): Map<string, AnyAgentTool> {
  const ports = fakePorts({ model: scriptedModel([]) });
  const set = createPreviewToolSet(access).create({ ports, jsonSchemaOf: () => ({}) });
  return new Map(set.map((tool) => [tool.name, tool]));
}

const context = {
  session: { projectId: 'proj-1', id: 's1' },
  signal: new AbortController().signal,
} as unknown as AgentToolContext;

const base: PreviewAccess = {
  openPreview: () => Promise.reject(new Error('unused')),
  publishBuild: () => Promise.reject(new Error('unused')),
  listBuilds: () => Promise.reject(new Error('unused')),
};

describe('the preview_server tool', () => {
  it('is offered only where the host can stop or restart, and passes the action on', async () => {
    expect(tools(base).has('preview_server')).toBe(false);
    const calls: string[] = [];
    const set = tools({
      ...base,
      controlLive: (projectId, action) => {
        calls.push(`${action} ${projectId}`);
        return Promise.resolve({ ok: true, value: { state: 'stopped', port: 5173 } });
      },
    });
    const tool = set.get('preview_server');
    expect(tool?.readOnly).toBe(false);
    expect(await tool?.execute(context, { action: 'stop' })).toEqual({
      ok: true,
      value: { state: 'stopped', port: 5173 },
    });
    expect(await tool?.execute(context, { action: 'restart' })).toEqual({
      ok: true,
      value: { state: 'stopped', port: 5173 },
    });
    expect(calls).toEqual(['stop proj-1', 'restart proj-1']);
    const bad = await tool?.input['~standard'].validate({ action: 'kill' });
    expect(bad !== undefined && 'issues' in bad && bad.issues !== undefined).toBe(true);
  });

  it('passes a refusal on with its reason, never as an empty answer', async () => {
    const set = tools({
      ...base,
      controlLive: () => Promise.resolve({ ok: false, reason: 'gap', message: 'The project has no live preview.' }),
    });
    expect(await set.get('preview_server')?.execute(context, { action: 'stop' })).toEqual({
      ok: false,
      reason: 'gap',
      message: 'The project has no live preview.',
    });
  });
});