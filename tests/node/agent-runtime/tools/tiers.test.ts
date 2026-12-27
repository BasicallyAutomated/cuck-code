/** A2.9: a written tool is registered for the session and runs only in a sandbox. A2.8's tool side: installs refuse, never open a network. */
import { afterEach, describe, expect, it } from 'vitest';
import { createInstallToolSet, createWrittenTools, type InstallAccess } from '@cuckcode/agent-runtime/tools';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import { done } from '@cuckcode/agent-runtime/testing';
import type { ToolHostPort } from '@cuckcode/agent-runtime/ports';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});
const call = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });

const SCRIPT =
  "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const {a,b}=JSON.parse(s);console.log(JSON.stringify({sum:a+b}))});";
const DEFINE = {
  name: 'add_numbers',
  description: 'Adds two integers and returns their sum.',
  language: 'node',
  script: SCRIPT,
  input_schema: {
    type: 'object',
    properties: { a: { type: 'integer' }, b: { type: 'integer' } },
    required: ['a', 'b'],
  },
};

describe('A2.9 tools the agent writes', () => {
  it('registers the tool for the session at once and runs it in the sandbox host', async () => {
    let reserved: ReadonlySet<string> = new Set();
    const written = createWrittenTools({
      appFolder: '.acmecode',
      isSandboxHost: () => true,
      reservedNames: () => reserved,
    });
    const r = await rig({
      replies: [
        [call('w', 'write_tool', DEFINE), done('tool_use')],
        // the very next model call uses the new tool, under its own name
        [call('u', 'add_numbers', { a: 2, b: 40 }), done('tool_use')],
        [done('end_turn')],
      ],
      runtime: { extraToolSets: [written.toolset], sessionTools: written.sessionTools },
    });
    live.push(r);
    reserved = new Set(r.runtime.catalogue.tools.map((t) => t.name));
    const s = await r.session();
    await r.runtime.runTurn(s.id, 'make me an adder and use it', r.io, new AbortController().signal);
    expect(r.model.requests[0]?.tools.some((t) => t.name === 'add_numbers')).toBe(false);
    const offered = r.model.requests[1]?.tools.find((t) => t.name === 'add_numbers');
    expect(offered?.inputSchema).toMatchObject({ properties: { a: { type: 'integer' } }, required: ['a', 'b'] });
    const result = r.model.requests[2]?.messages.at(-1)?.content[0] as { content: string; isError: boolean };
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content)).toMatchObject({ output: { sum: 42 } });
    expect(written.registered(s.id)).toEqual(['add_numbers']);
    // another session does not get it
    const other = await r.session();
    expect(written.sessionTools(other.id)).toEqual([]);
  });

  it('a host that is not a sandbox refuses both writing and running: the script never starts', async () => {
    const written = createWrittenTools({
      appFolder: '.acmecode',
      isSandboxHost: (host) => host.name === 'sandbox',
      reservedNames: () => new Set(),
    });
    const r = await rig({ runtime: { extraToolSets: [written.toolset], sessionTools: written.sessionTools } });
    live.push(r);
    const s = await r.session();
    const refused = await r.run('write_tool', DEFINE, s);
    expect(refused).toMatchObject({ ok: false, reason: 'refused' });
    expect(written.registered(s.id)).toEqual([]);

    // A "planted" run: the tool was registered while the host WAS a sandbox, then the session's host became the hub's
    // own process. The run is refused and no command reaches that host.
    let sandbox = true;
    const calls: string[] = [];
    const real = inProcessToolHost(r.host);
    const swappable: ToolHostPort = {
      hello: async () => ({
        ...(await real.hello()),
        host: { name: sandbox ? 'sandbox' : 'hub-process', version: '1', platform: 'linux' },
      }),
      call: (c, o) => (calls.push(c.tool), real.call(c, o)),
      setMode: (m) => real.setMode(m),
      onPermissionRequest: (h) => real.onPermissionRequest(h),
    };
    const ports = { ...r.ports, toolHost: swappable };
    const context = {
      session: s,
      ports,
      ledger: s.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    };
    const define = r.runtime.catalogue.get('write_tool');
    expect(await define?.execute(context, DEFINE)).toMatchObject({ ok: true });
    const tool = written.sessionTools(s.id)[0];
    expect(await tool?.execute(context, { a: 1, b: 2 })).toMatchObject({ ok: true, value: { output: { sum: 3 } } });
    sandbox = false;
    calls.length = 0;
    expect(await tool?.execute(context, { a: 1, b: 2 })).toMatchObject({ ok: false, reason: 'refused' });
    expect(calls).not.toContain('cmd.run');
    // no host at all: also refused
    expect(await tool?.execute({ ...context, ports: { ...ports, toolHost: null } }, { a: 1, b: 2 })).toMatchObject({
      ok: false,
      reason: 'refused',
    });
  });

  it('refuses a built-in name, a bad name, a bad schema and an input the schema does not allow', async () => {
    const written = createWrittenTools({
      appFolder: '.acmecode',
      isSandboxHost: () => true,
      reservedNames: () => new Set(['read_file']),
    });
    const r = await rig({ runtime: { extraToolSets: [written.toolset], sessionTools: written.sessionTools } });
    live.push(r);
    const s = await r.session();
    expect(await r.run('write_tool', { ...DEFINE, name: 'read_file' }, s)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await r.run('write_tool', { ...DEFINE, name: 'Bad-Name' }, s)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(
      await r.run(
        'write_tool',
        { ...DEFINE, input_schema: { type: 'object', properties: { x: { type: 'array' } } } },
        s,
      ),
    ).toMatchObject({ ok: false });
    expect(await r.run('write_tool', DEFINE, s)).toMatchObject({ ok: true });
    const tool = written.sessionTools(s.id)[0];
    expect((await tool?.input['~standard'].validate({ a: 'x', b: 1 }))?.issues).toBeDefined();
    expect((await tool?.input['~standard'].validate({ a: 1, b: 1, c: 2 }))?.issues).toBeDefined();
  });
});

describe('A2.8 installs (the tool side)', () => {
  const access: InstallAccess = {
    images: () => [
      {
        id: 'node-22',
        title: 'Node 22',
        description: 'd',
        managers: ['npm'],
        ref: 'docker.io/library/node@sha256:' + 'a'.repeat(64),
      },
    ],
    install: (request) =>
      Promise.resolve({
        status: 'refused',
        reason: `no egress proxy: ${request.manager} ${request.packages.join(' ')} was not downloaded`,
      }),
  };

  it('a refused install says why and is never retried around; bad package names never reach the host', async () => {
    const r = await rig({ runtime: { extraToolSets: [createInstallToolSet(access)] } });
    live.push(r);
    const s = await r.session();
    const refused = await r.run('install_packages', { manager: 'npm', packages: ['left-pad'] }, s);
    expect(refused).toMatchObject({ ok: false, reason: 'refused' });
    expect(refused.ok ? '' : refused.message).toContain('no egress proxy');
    expect(await r.run('install_packages', { manager: 'pip', packages: ['--index-url=http://evil'] }, s)).toMatchObject(
      { ok: false, reason: 'invalid' },
    );
    expect(await r.run('install_packages', { manager: 'pip', packages: [] }, s)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await r.run('list_toolbox_images', {}, s)).toMatchObject({
      ok: true,
      value: { images: [{ id: 'node-22' }] },
    });
  });
});
