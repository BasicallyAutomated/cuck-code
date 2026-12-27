/**
 * A2.17's composer entry points in the Code tab (src/features/code/views/tools/composer.ts and the agent controller's
 * model choice): `/model` and `/effort` reach every later message of the session (and `default` gives the choice back),
 * and a `#` note lands in the right instruction file against the etag it was read at.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, tests: true, languageServer: true },
  }),
);
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeFile, WriteCodeFileRequest } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { createAgentController, type AgentController } from '../../../../src/features/code/state/agent.ts';
import {
  addQuickNote,
  parseEffort,
  parseModel,
  parseQuickNote,
} from '../../../../src/features/code/views/tools/composer.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];
const controllers: AgentController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  for (const handle of handles.splice(0)) handle.dispose();
});

function file(path: string, content: string, extra: Partial<CodeFile> = {}): CodeFile {
  return {
    path,
    content,
    etag: `etag-${path}`,
    size: content.length,
    binary: false,
    encoding: 'utf-8',
    lineEnding: 'lf',
    totalLines: content.split('\n').length,
    startLine: 1,
    endLine: content.split('\n').length,
    truncated: false,
    language: 'markdown',
    ...extra,
  };
}

/** A workspace's files: `readFile` throws `not_found` for a missing one, `writeFile` records each body. */
function folder(files: Record<string, CodeFile>) {
  const writes: WriteCodeFileRequest[] = [];
  return {
    writes,
    readFile: (path: string) => {
      const found = files[path];
      return found === undefined ? Promise.reject(new Error('not_found')) : Promise.resolve(found);
    },
    writeFile: (body: WriteCodeFileRequest) => {
      writes.push(body);
      return Promise.resolve({});
    },
  };
}

describe('A2.17 composer entry points', () => {
  it('reads /effort and /model arguments', () => {
    expect(parseEffort('')).toBe('show');
    expect(parseEffort('HIGH')).toBe('high');
    expect(parseEffort('default')).toBeNull();
    expect(parseEffort('extreme')).toBe('invalid');
    expect(parseModel('  ')).toEqual({ kind: 'show' });
    expect(parseModel('claude-x')).toEqual({ kind: 'pick', modelId: 'claude-x' });
    expect(parseModel('Default')).toEqual({ kind: 'pick', modelId: null });
    // Main-turn Auto: `/model auto` routes every message over the ladder, whatever the session's routing mode.
    expect(parseModel('Auto')).toEqual({ kind: 'pick', modelId: 'auto' });
    expect(parseQuickNote('# keep it short')).toEqual({ scope: 'project', note: 'keep it short' });
  });

  it('# appends to CLAUDE.md against the etag read; else AGENTS.md; else creates CLAUDE.md', async () => {
    const both = folder({ 'CLAUDE.md': file('CLAUDE.md', 'old\n'), 'AGENTS.md': file('AGENTS.md', 'a\n') });
    expect(await addQuickNote(both, { scope: 'project', note: 'use pnpm' })).toEqual({
      path: 'CLAUDE.md',
      created: false,
    });
    expect(both.writes).toEqual([{ path: 'CLAUDE.md', content: 'old\n- use pnpm\n', baseEtag: 'etag-CLAUDE.md' }]);

    const agents = folder({ 'AGENTS.md': file('AGENTS.md', 'a\n') });
    expect((await addQuickNote(agents, { scope: 'project', note: 'tabs' })).path).toBe('AGENTS.md');
    expect(agents.writes[0]?.baseEtag).toBe('etag-AGENTS.md');

    const none = folder({});
    expect(await addQuickNote(none, { scope: 'local', note: 'mine' })).toEqual({
      path: 'CLAUDE.local.md',
      created: true,
    });
    expect(none.writes).toEqual([{ path: 'CLAUDE.local.md', content: '- mine\n', baseEtag: null }]);
  });

  it('a file read only in part is never rewritten; #user is refused (no user file in the browser)', async () => {
    const big = folder({ 'CLAUDE.md': file('CLAUDE.md', 'first page', { truncated: true }) });
    await expect(addQuickNote(big, { scope: 'project', note: 'x' })).rejects.toThrow('too large');
    expect(big.writes).toEqual([]);
    const none = folder({});
    await expect(addQuickNote(none, { scope: 'user', note: 'x' })).rejects.toThrow('no user instruction file');
    expect(none.writes).toEqual([]);
  });

  it('/model and /effort ride every later message of the session; default gives the choice back', async () => {
    const handle = createInProcessApiClient({
      scenario: DEFAULT_SCENARIO,
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const backend = createServerWorkspace({ api: handle.client, projectId: SAMPLE_PROJECT_ID, languageServer: true });
    const startTurn = vi.spyOn(backend, 'startTurn');
    const agent = createAgentController({
      api: handle.client,
      backend,
      markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
      switches: codeWorkspaceSwitches('web'),
      permissionMode: 'ask',
    });
    controllers.push(agent);
    await agent.start();
    agent.setChoice({ modelId: 'model-x' });
    agent.setChoice({ effort: 'max' });
    expect(agent.state().choice).toEqual({ modelId: 'model-x', effort: 'max' });
    await agent.send('hello');
    expect(startTurn.mock.calls.at(-1)?.[1]).toMatchObject({ modelId: 'model-x', effort: 'max' });
    agent.setChoice({ modelId: null, effort: null });
    await agent.send('hello again');
    const plain = startTurn.mock.calls.at(-1)?.[1];
    expect(plain && 'modelId' in plain).toBe(false);
    expect(plain && 'effort' in plain).toBe(false);
  });
});
