import { describe, expect, it } from 'vitest';
import type { MemoryCaller } from '@cuckcode/memory';
import type { AgentToolContext } from '../../../../packages/agent-runtime/src/tools/types.ts';
import { documentToolSet } from './tools.ts';
import type { ProjectDocumentsService } from './service.ts';

function readTool(current: { version: number; body: string } | null, files: readonly string[]) {
  const service = { versions: () => Promise.resolve({ current }) } as unknown as ProjectDocumentsService;
  const set = documentToolSet({
    service: () => Promise.resolve(service),
    callerOf: () => Promise.resolve({} as MemoryCaller),
  });
  const tool = set
    .create({ ports: {}, jsonSchemaOf: () => ({}) } as never)
    .find((t) => t.name === 'read_project_document');
  if (tool === undefined) throw new Error('no tool');
  const context = {
    session: { id: 's', projectId: 'p' },
    signal: new AbortController().signal,
    ports: {
      toolHost: {
        call: (call: { tool: string; input: { path: string } }) =>
          Promise.resolve(
            files.includes(call.input.path)
              ? {
                  ok: true,
                  output: { path: call.input.path, kind: 'file', size: 1, mtimeMs: 0, etag: null, binary: false },
                }
              : { ok: false, error: { code: 'not_found', message: 'no' } },
          ),
      },
    },
  } as unknown as AgentToolContext;
  return (kind: string) => tool.execute(context, { kind });
}

describe('read_project_document with nothing written', () => {
  it('says there is no brief yet and what is there to orient from, not a bare null', async () => {
    const result = await readTool(null, ['README.md', 'AGENTS.md'])('brief');
    expect(result).toMatchObject({ ok: true });
    const value = (result as { value: { written: false; message: string; orientation: string[] } }).value;
    expect(value.written).toBe(false);
    expect(value.message).toContain('No brief yet');
    expect(value.orientation).toEqual(['AGENTS.md', 'README.md', 'list_sessions']);
  });

  it('still returns a written document as it was', async () => {
    const result = await readTool({ version: 2, body: 'hello' }, [])('handoff');
    expect(result).toEqual({ ok: true, value: { version: 2, body: 'hello' } });
  });
});
