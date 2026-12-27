import { describe, expect, it } from 'vitest';
import type { AgentToolContext } from '../types.ts';
import { toolset } from './index.ts';
import { withoutTrailingAmpersand } from './trailing-background.ts';

describe('withoutTrailingAmpersand', () => {
  it('finds a bare trailing &', () => {
    expect(withoutTrailingAmpersand('npx serve &')).toBe('npx serve');
    expect(withoutTrailingAmpersand('nohup node app.js > log.txt 2>&1 &\n')).toBe('nohup node app.js > log.txt 2>&1');
    expect(withoutTrailingAmpersand('cd a && node s.js&')).toBe('cd a && node s.js');
  });
  it('leaves everything else alone', () => {
    for (const c of ['make', 'a && b', 'echo "x &"', "echo 'a &", 'cmd >&', 'cmd 2>&', 'echo a\\&', '&', 'a &&']) {
      expect(withoutTrailingAmpersand(c)).toBeNull();
    }
  });
});

describe('run_command with a trailing &', () => {
  it('starts it in the background (the & stripped) and says so', async () => {
    const spawned: Record<string, unknown>[] = [];
    const port = {
      hello: () => Promise.resolve({ tools: ['cmd.run', 'proc.spawn', 'proc.read', 'proc.kill'] }),
      call: (call: { tool: string; input: Record<string, unknown> }) => {
        if (call.tool === 'proc.spawn') {
          spawned.push(call.input);
          return Promise.resolve({ ok: true, output: { procId: 'p1', pid: 1, startedAt: 0 } });
        }
        if (call.tool === 'proc.read') {
          return Promise.resolve({
            ok: true,
            output: { procId: 'p1', data: '', offset: 0, nextOffset: 0, dropped: 0, state: 'running', exitCode: null },
          });
        }
        return Promise.resolve({ ok: false, error: { code: 'unsupported', message: call.tool } });
      },
    };
    const context = {
      session: { id: 's1', projectId: 'p1' },
      ports: { toolHost: port },
      signal: new AbortController().signal,
      emitPart: () => undefined,
    } as unknown as AgentToolContext;
    const tool = toolset.create({} as never).find((t) => t.name === 'run_command');
    if (tool === undefined) throw new Error('run_command is not offered');
    const answer = await tool.execute(context, { command: 'npx serve &' });
    expect(spawned[0]).toMatchObject({ command: 'npx serve' });
    expect(answer).toMatchObject({ ok: true, value: { processId: 'p1' } });
    expect(JSON.stringify(answer)).toContain('trailing');
  });
});
