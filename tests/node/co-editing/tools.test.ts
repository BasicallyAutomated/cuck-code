/**
 * A4g.9: the agent's co-edit folder end to end over the real service and tool port, with a disk and a check runner
 * in memory: the folder registers only with its host extension, inputs are validated, refusals come back as
 * `ok: false` with their code, every agent gets the check result, and the write guard refuses a direct write.
 * NEGATIVE CONTROLS: an edit outside the agent's claim and a release-commit without a message are refused.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { attachHostExtension, CO_EDIT, createCatalogue, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CoEditCheckPort } from '../../../server/features/co-editing/checks.ts';
import { guardToolHost, sharedPathRefusal } from '../../../server/features/co-editing/guard.ts';
import { DiskConflict, etagOf, type CoEditDiskPort } from '../../../server/features/co-editing/ports.ts';
import { CoEditService } from '../../../server/features/co-editing/service.ts';
import { coEditToolPort } from '../../../server/features/co-editing/tool-port.ts';

const session = (id: string): AgentSession => ({
  id,
  projectId: 'p',
  profile: 'code',
  mode: 'acceptEdits',
  parentId: null,
  subagent: null,
  title: id,
  status: 'running',
  ledger: { kind: 'session', projectId: 'p', sessionId: id },
  createdAt: 0,
  updatedAt: 0,
});

function memoryDisk(files: Record<string, string>): CoEditDiskPort {
  return {
    read: (file) =>
      Promise.resolve({ text: files[file] ?? '', etag: file in files ? etagOf(files[file] ?? '') : null }),
    write(file, text, baseEtag) {
      const now = file in files ? etagOf(files[file] ?? '') : null;
      if (now !== baseEtag) return Promise.reject(new DiskConflict(file));
      files[file] = text;
      return Promise.resolve({ etag: etagOf(text) });
    },
  };
}

const checks: CoEditCheckPort = {
  run: ({ path, revision, overlay }) =>
    Promise.resolve({
      path,
      revision,
      typecheck: {
        status: (overlay.get(path) ?? '').includes('oops') ? 'failed' : 'passed',
        output: '',
        durationMs: 1,
      },
      tests: { status: 'passed', output: '', durationMs: 1, files: ['a.test.ts'] },
    }),
  dispose: () => Promise.resolve(),
};

function setup() {
  const files: Record<string, string> = { 'a.ts': 'one\ntwo\nthree\n' };
  const service = new CoEditService({
    now: () => 0,
    project: () => ({ root: '/p', disk: memoryDisk(files), git: null, checks }),
  });
  const agent = (id: string) => {
    const ports = fakePorts({ model: scriptedModel([]) });
    attachHostExtension(
      ports,
      CO_EDIT,
      coEditToolPort(service, { projectId: 'p', agentOf: (s) => ({ id: s, name: s, featureId: 'f' }) }),
    );
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
    return async (name: string, input: unknown) => {
      const tool: AnyAgentTool | undefined = catalogue.get(name);
      if (tool === undefined) throw new Error(`no ${name}`);
      const parsed = await tool.input['~standard'].validate(input);
      if (!('value' in parsed)) return { invalid: parsed.issues[0]?.message };
      return tool.execute(
        {
          session: session(id),
          ports,
          ledger: session(id).ledger,
          signal: new AbortController().signal,
          emitPart: () => undefined,
        },
        parsed.value,
      );
    };
  };
  return { files, service, ann: agent('ann'), bo: agent('bo') };
}

describe('the co-edit tools (A4g.9)', () => {
  it('registers nothing without the host extension', () => {
    const catalogue = createCatalogue({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) });
    expect(catalogue.get('open_shared_file')).toBeUndefined();
  });

  it('claims, edits, delivers the check to every agent and writes through the shared copy', async () => {
    const { files, service, ann, bo } = setup();
    expect(await ann('open_shared_file', { path: 'a.ts' })).toMatchObject({ ok: true, value: { revision: 0 } });
    await bo('open_shared_file', { path: 'a.ts' });
    const claimed = await ann('claim_region', { path: 'a.ts', excerpt: 'two' });
    expect(claimed).toMatchObject({ ok: true, value: { claim: { startLine: 2, mine: true } } });
    const id = (claimed as { value: { claim: { id: string } } }).value.claim.id;
    expect(await bo('edit_shared', { path: 'a.ts', revision: 0, from: 4, to: 7, insert: 'TWO' })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^held:/) as unknown,
    });
    expect(await ann('edit_shared', { path: 'a.ts', claimId: id, oldText: 'two', newText: 'oops' })).toMatchObject({
      ok: true,
      value: { revision: 1 },
    });
    await service.get('p', 'a.ts')?.settled();
    const seen = await bo('open_shared_file', { path: 'a.ts' });
    expect(JSON.stringify(seen)).toContain('revision 1: typecheck failed, tests passed (1 files)');
    expect(files['a.ts']).toBe('one\ntwo\nthree\n');
    expect(await ann('release_shared', { path: 'a.ts', then: 'write' })).toMatchObject({
      ok: true,
      value: { released: 1, written: 1 },
    });
    expect(files['a.ts']).toBe('one\noops\nthree\n');
  });

  it('refuses an edit outside the agent’s claim and a commit without a message (NEGATIVE CONTROLS)', async () => {
    const { ann } = setup();
    await ann('open_shared_file', { path: 'a.ts' });
    expect(await ann('edit_shared', { path: 'a.ts', revision: 0, from: 0, to: 3, insert: 'ONE' })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^not_claimed:/) as unknown,
    });
    expect(await ann('release_shared', { path: 'a.ts', then: 'commit' })).toEqual({
      invalid: 'a commit needs a message',
    });
    expect(await ann('claim_region', { path: 'a.ts' })).toEqual({
      invalid: 'give an excerpt, or revision, start and end',
    });
  });

  it('guards a direct write or commit of a shared file, and nothing else', async () => {
    const { service, ann } = setup();
    await ann('open_shared_file', { path: 'a.ts' });
    const host = guardToolHost(createMemoryToolHost({ files: { 'a.ts': 'x', 'b.ts': 'y' } }), service, 'p');
    const write = await host.call(
      { id: '1', tool: 'fs.write', input: { path: './a.ts', content: 'z' } },
      { grant: true },
    );
    expect(write).toMatchObject({ ok: false, error: { code: 'protected_path', details: { reason: 'shared_copy' } } });
    expect(
      (await host.call({ id: '2', tool: 'fs.write', input: { path: 'b.ts', content: 'z' } }, { grant: true })).ok,
    ).toBe(true);
    expect(sharedPathRefusal(service, 'p', { tool: 'git.commit', input: { message: 'x' } })).toBe('a.ts');
    expect(
      sharedPathRefusal(service, 'p', { tool: 'git.commit', input: { message: 'x', paths: ['b.ts'] } }),
    ).toBeNull();
    expect(sharedPathRefusal(service, 'p', { tool: 'fs.read', input: { path: 'a.ts' } })).toBeNull();
  });
});
