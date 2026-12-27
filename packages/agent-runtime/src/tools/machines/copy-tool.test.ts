/**
 * `copy_files` and `ssh` as the model meets them: machines named by name or hostname (resolved before the gate, so
 * the card and `machineOf` name the destination), an unknown name answering "did you mean …?", a refused destination
 * writing nothing, and find_tools finding the copy tool for "copy files between machines".
 */
import { describe, expect, it } from 'vitest';
import type { AgentToolContext } from '../types.ts';
import { createCatalogue } from '../catalogue.ts';
import { fakePorts, scriptedModel } from '../../testing/index.ts';
import type { FileHost, Listing } from './copy.ts';
import { copyFilesTool, type CopyFilesInput } from './copy-tool.ts';
import { sshTool } from './ssh-tool.ts';
import type { MachinesPort, MachineView, RunOnMachineInput } from './index.ts';

const view = (over: Partial<MachineView> & Pick<MachineView, 'machineId' | 'name'>): MachineView => ({
  os: 'linux',
  arch: 'x64',
  mine: true,
  connected: true,
  workerEnabled: true,
  level: 'direct',
  gpu: false,
  lastSeenAt: '2026-11-25T00:00:00Z',
  reachedBy: 'worker',
  folder: null,
  modes: ['tools'],
  toolsNeedFolder: true,
  noToolsBecause: null,
  ...over,
});

const MACHINES = [
  view({ machineId: 'm_studio', name: 'Office PC', hostname: 'desktop-50f.lan', addresses: ['10.20.12.162'] }),
  view({ machineId: 'hub-buildbox', name: 'buildbox', reachedBy: 'autohub', modes: ['tools', 'shell'], level: 'full' }),
];

/** An in-memory folder as a FileHost. */
function memoryHost(files: Map<string, Uint8Array>, label: string): FileHost {
  const sha = async (bytes: Uint8Array): Promise<string> =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  return {
    label,
    chunkBytes: 4,
    list: (path): Promise<Listing | null> => {
      if (files.has(path))
        return Promise.resolve({
          kind: 'file',
          files: [{ path: '', size: files.get(path)?.length ?? 0, executable: false }],
        });
      const inside = [...files].filter(([name]) => name.startsWith(`${path}/`));
      return Promise.resolve(
        inside.length === 0
          ? null
          : {
              kind: 'dir',
              files: inside.map(([name, bytes]) => ({
                path: name.slice(path.length + 1),
                size: bytes.length,
                executable: false,
              })),
            },
      );
    },
    size: (path) => Promise.resolve(files.get(path)?.length ?? null),
    sha256: async (path, _signal, bytes) => {
      const file = files.get(path);
      return file === undefined ? null : sha(bytes === undefined ? file : file.subarray(0, bytes));
    },
    read: (path, offset, length) =>
      Promise.resolve((files.get(path) ?? new Uint8Array()).subarray(offset, offset + length)),
    append: (path, bytes) => {
      files.set(path, new Uint8Array([...(files.get(path) ?? []), ...bytes]));
      return Promise.resolve();
    },
    truncate: (path) => {
      files.set(path, new Uint8Array());
      return Promise.resolve();
    },
    commit: (from, to) => {
      files.set(to, files.get(from) ?? new Uint8Array());
      files.delete(from);
      return Promise.resolve();
    },
    remove: (path) => {
      files.delete(path);
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

function setup(options: { readonly refuseWrites?: boolean } = {}) {
  const text = (value: string): Uint8Array => new TextEncoder().encode(value);
  const project = new Map<string, Uint8Array>([
    ['dist/app.js', text('console.log(1)\n')],
    ['dist/a/b.txt', text('nested')],
  ]);
  const studio = new Map<string, Uint8Array>();
  const runs: RunOnMachineInput[] = [];
  const port: MachinesPort & Required<Pick<MachinesPort, 'files' | 'run'>> = {
    list: () => Promise.resolve({ visible: MACHINES, notVisible: 0 }),
    run: (_session, input) => {
      runs.push(input);
      return Promise.resolve({
        ok: true,
        value: { machineName: 'x', reachedBy: 'worker', exitCode: 0, output: 'ok\n', truncated: false, ms: 1 },
      });
    },
    files: (_session, target) => {
      if (target.kind === 'project')
        return Promise.resolve({ ok: true, host: memoryHost(project, 'the project'), path: target.path });
      if (target.write && options.refuseWrites === true)
        return Promise.resolve({ ok: false, reason: 'refused', message: 'You may use this machine up to sandbox.' });
      return Promise.resolve({
        ok: true,
        host: memoryHost(studio, target.machineId),
        path: target.path.replace(/^\//, ''),
      });
    },
  };
  const context = {
    session: { id: 's1', projectId: 'p1' },
    signal: new AbortController().signal,
    emitPart: () => undefined,
  } as unknown as AgentToolContext;
  return { project, studio, runs, port, context };
}

describe('copy_files', () => {
  it('copies the project to a machine named by its hostname, and the gate names the destination', async () => {
    const { studio, port, context } = setup();
    const tool = copyFilesTool(port);
    const asked: CopyFilesInput = { from: { path: 'dist' }, to: { machine: 'desktop-50f', path: '/srv/app' } };
    const prepared = await tool.prepare?.(context, asked);
    expect(tool.target(prepared as never)).toBe('copy project:dist → m_studio:/srv/app');
    expect(tool.machineOf?.(prepared as never)).toBe('m_studio');
    const result = await tool.execute(context, prepared);
    expect(result).toMatchObject({ ok: true, value: { files: 2, verified: true, road: 'through this app' } });
    expect(new TextDecoder().decode(studio.get('srv/app/a/b.txt') ?? new Uint8Array())).toBe('nested');
  });

  it('negative control: a refused destination answers refused and writes nothing', async () => {
    const { studio, port, context } = setup({ refuseWrites: true });
    const result = await copyFilesTool(port).execute(context, {
      from: { path: 'dist' },
      to: { machine: 'Office PC', path: '/srv/app' },
    });
    expect(result).toMatchObject({ ok: false, reason: 'refused' });
    expect(studio.size).toBe(0);
  });

  it('an unknown machine answers did you mean', async () => {
    const { port, context } = setup();
    const result = await copyFilesTool(port).execute(context, {
      from: { path: 'dist' },
      to: { machine: 'ofice-pc', path: '/x' },
    });
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(result.ok ? '' : result.message).toMatch(/Did you mean "Office PC" \(m_studio\)/);
  });
});

describe('ssh', () => {
  it('runs as a shell where the person holds Full on a machine with a shell road, in cwd', async () => {
    const { runs, port, context } = setup();
    const result = await sshTool(port).execute(context, { machine: 'buildbox', command: 'uptime', cwd: '/srv' });
    expect(result.ok).toBe(true);
    expect(runs[0]).toMatchObject({ machineId: 'hub-buildbox', shell: true, command: "cd '/srv' && uptime" });
  });

  it('runs a Direct tool call on a paired worker, and needs cwd there', async () => {
    const { runs, port, context } = setup();
    const missing = await sshTool(port).execute(context, { machine: '10.20.12.162', command: 'ls' });
    expect(missing).toMatchObject({ ok: false, reason: 'invalid' });
    await sshTool(port).execute(context, { machine: '10.20.12.162', command: 'ls', cwd: '/home/u' });
    expect(runs.at(-1)).toMatchObject({ machineId: 'm_studio', direct: true, folder: '/home/u' });
  });

  it('an unknown name answers did you mean, and nothing runs', async () => {
    const { runs, port, context } = setup();
    const result = await sshTool(port).execute(context, { machine: 'buildboxx', command: 'ls' });
    expect(result.ok ? '' : result.message).toMatch(/Did you mean "buildbox"/);
    expect(runs).toHaveLength(0);
  });
});

describe('find_tools', () => {
  it('finds copy_files for moving files between machines', async () => {
    const { port } = setup();
    const ports = fakePorts({ model: scriptedModel([]) });
    Reflect.set(ports, 'machines', port);
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
    const find = catalogue.get('find_tools');
    for (const query of [
      'copy files to a machine',
      'transfer files between machines',
      'move files to another machine',
    ]) {
      const found = await find?.execute({} as AgentToolContext, { query, limit: 3 });
      expect(found?.ok ? (found.value as { name: string }[]).map((tool) => tool.name) : [], query).toContain(
        'copy_files',
      );
    }
  });
});
