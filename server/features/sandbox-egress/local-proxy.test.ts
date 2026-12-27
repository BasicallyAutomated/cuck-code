/**
 * This machine's egress proxy for a project (./local-proxy.ts), its rules without a browser: the policy a project's
 * settings give it (the page-asset hosts with the network off, none when they are switched off, the registries and
 * the allow list when it is on, a block over all of them), and what a session's sandbox gets (the proxy's folder bound
 * in read-only in every mode, the command relay and its proxy variables only in a sandbox without the internet).
 * The browser, the real sandbox and the internet are ./verify-browser-egress.test.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAGE_ASSET_HOSTS, type CodeProject } from '../../../src/api/contract/index.ts';
import { REGISTRY_HOSTS } from '../../../runner/src/egress/registries.ts';
import type { HostProcesses, ProcessSpec } from '../../../packages/tool-host/src/host/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { DEFAULT_PROJECT_SETTINGS } from '../code/projects-service.ts';
import { commandProxyEnv, COMMAND_PROXY_PORT, sandboxArgs, sandboxedProcesses } from '../sessions/local-sandbox.ts';
import { LocalEgress, localEgressPolicy } from './local-proxy.ts';

describe('the local egress policy', () => {
  let t: TestServer;
  let project: CodeProject;
  beforeAll(async () => {
    t = await testServer();
    const made = await t.request('POST', '/v1/code/projects', { body: { name: 'Policy', source: { kind: 'empty' } } });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
  });
  afterAll(async () => {
    await t.close();
  });
  const place = { scope: 'personal' as const, orgId: null, ownerId: null };
  const policyOf = (settings: Partial<typeof DEFAULT_PROJECT_SETTINGS>) =>
    localEgressPolicy(t.built.services, {
      id: project.id,
      place: { ...place, id: project.id },
      settings: { ...DEFAULT_PROJECT_SETTINGS, ...settings },
    });

  it('with the network off: only the page-asset hosts, the project’s block list over them', async () => {
    const policy = await policyOf({ networkBlock: ['unpkg.com'] });
    expect(policy?.allow).toEqual([]);
    expect(policy?.assets).toEqual([...PAGE_ASSET_HOSTS]);
    expect(policy?.block).toEqual(['unpkg.com']);
  });

  it('with the asset hosts switched off and the network off: no policy, so nothing leaves', async () => {
    expect(await policyOf({ networkAssets: false })).toBeNull();
  });

  it('with the network on: the registries and the allow list, plus the asset hosts unless switched off', async () => {
    const on = await policyOf({ network: 'registries', networkAllow: ['api.example.com'] });
    expect(on?.allow).toEqual([...REGISTRY_HOSTS, 'api.example.com']);
    expect(on?.assets).toEqual([...PAGE_ASSET_HOSTS]);
    const noAssets = await policyOf({ network: 'custom', networkAllow: ['api.example.com'], networkAssets: false });
    expect(noAssets?.allow).toEqual(['api.example.com']);
    expect(noAssets?.assets).toEqual([]);
  });

  it('a project’s listener follows its settings, and its place is a short folder with the socket and the relay', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'cce-'));
    const egress = new LocalEgress(t.built.services, { base });
    try {
      const settings = { ...DEFAULT_PROJECT_SETTINGS };
      const where = await egress.ensure({ id: project.id, place: { ...place, id: project.id }, settings });
      expect(where).toMatchObject({ open: true, networkOn: false });
      expect(where.socket.startsWith(where.dir)).toBe(true);
      expect(where.socket.length).toBeLessThan(108);
      expect(egress.proxy.has(project.id)).toBe(true);
      const closed = await egress.ensure({
        id: project.id,
        place: { ...place, id: project.id },
        settings: { ...settings, networkAssets: false },
      });
      expect(closed.open).toBe(false);
      expect((await egress.sessionDir('s-1')).startsWith(base)).toBe(true);
    } finally {
      await egress.close();
      await rm(base, { recursive: true, force: true });
    }
  });
});

describe('a session sandbox and the project’s proxy', () => {
  const egress = { dir: '/tmp', socket: '/tmp/egress.sock', relay: '/tmp/relay.mjs', proxyCommands: true };

  it('binds the proxy’s folder in read-only, and the run folder writable', () => {
    const args = sandboxArgs('/srv/project', { egress, writable: ['/tmp'] });
    const ro = args.findIndex(
      (arg, index) => arg === '--ro-bind' && args[index + 1] === '/tmp' && args[index + 2] === '/tmp',
    );
    expect(ro).toBeGreaterThan(args.indexOf('--tmpfs'));
    expect(args.some((arg, index) => arg === '--bind' && args[index + 1] === '/tmp')).toBe(true);
  });

  it('without the internet, commands get the relay and the proxy variables; with it, neither', async () => {
    const off = sandboxArgs('/srv/project', { egress });
    for (const [name, value] of Object.entries(commandProxyEnv(COMMAND_PROXY_PORT)))
      expect(off.join(' ')).toContain(`--setenv ${name} ${value}`);
    expect(sandboxArgs('/srv/project', { egress, network: true })).not.toContain('HTTPS_PROXY');
    expect(sandboxArgs('/srv/project', { egress: { ...egress, proxyCommands: false } })).not.toContain('HTTPS_PROXY');
    const commands: string[] = [];
    const inner: HostProcesses = {
      quote: (text) => `'${text}'`,
      run: (spec) => {
        commands.push(spec.command);
        return Promise.resolve({ exitCode: 0, signal: null });
      },
    };
    const spec: ProcessSpec = {
      command: 'npm i',
      cwd: '/srv/project',
      env: {},
      signal: new AbortController().signal,
      onOutput: () => undefined,
    };
    await sandboxedProcesses(inner, '/usr/bin/bwrap', '/srv/project', { egress }).run(spec);
    await sandboxedProcesses(inner, '/usr/bin/bwrap', '/srv/project', { egress, network: true }).run(spec);
    expect(commands[0]).toContain(`'/tmp/relay.mjs' '/tmp/egress.sock' '${String(COMMAND_PROXY_PORT)}' '--'`);
    expect(commands[1]).not.toContain('relay.mjs');
  });
});
