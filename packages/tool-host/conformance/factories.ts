/**
 * Factories for the hosts this repo ships: the in-memory host, the Node host in a temp folder, and the Node host
 * behind the wire (server + client over an in-memory channel, so every frame is serialized), and the Rust host
 * (src-tauri/tool-host) as a process over stdio. A new host adds its own factory and calls `defineConformanceSuite`
 * with it.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AuditEntry } from '../src/policy/audit.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../src/policy/commands.ts';
import type { GateOptions } from '../src/policy/gate.ts';
import type { MemoryEntry } from '../src/memory/fs.ts';
import { createMemoryToolHost } from '../src/memory/index.ts';
import { createNodeToolHost, spawnToolHost } from '../src/node/index.ts';
import type { ToolHost } from '../src/host/types.ts';
import { channelPair } from '../src/wire/channel.ts';
import { connectToolHost } from '../src/wire/client.ts';
import { serveToolHost } from '../src/wire/server.ts';
import { MATH_RULES, type ConformanceFixture } from './fixture.ts';
import type { ConformanceHost, HostFactory, HostSettings } from './suite.ts';

function gateOptions(settings: HostSettings): GateOptions {
  return {
    mode: settings.mode,
    allowBypass: settings.allowBypass ?? false,
    commands: new CommandPolicy({ allow: settings.allow ?? [], deny: DEFAULT_DENY_PATTERNS }),
    ...(settings.ask === undefined ? {} : { ask: (request) => settings.ask?.(request) ?? Promise.resolve('deny') }),
  };
}

function inProcess(host: ToolHost): ConformanceHost {
  return {
    hello: host.hello(),
    call: (call, context) => host.call(call, context),
    subscribe: (listener) => host.subscribe(listener),
    audit: () => host.audit.entries(),
    setMode: (mode) => {
      host.permissions.setMode(mode);
    },
  };
}

// ── in-memory ───────────────────────────────────────────────────────────────────────────────────────

const MEMORY_ROOT = '/workspace';
const MEMORY_OUTSIDE = '/outside';

export const memoryFactory: HostFactory = (fixture, settings) => {
  const files: Record<string, MemoryEntry> = { ...fixture.files };
  for (const [link, target] of Object.entries(fixture.symlinks)) {
    files[link] = {
      symlink: typeof target === 'string' ? target : path.posix.join(MEMORY_OUTSIDE, target.outside),
    };
  }
  const outside = Object.fromEntries(
    Object.entries(fixture.outside).map(([name, content]) => [path.posix.join(MEMORY_OUTSIDE, name), content]),
  );
  const host = createMemoryToolHost({
    files,
    outside,
    root: MEMORY_ROOT,
    git: fixture.git,
    tests: { command: settings.testCommand, rules: MATH_RULES },
    env: { PATH: '/usr/bin:/bin', HOME: '/home/dev', ...settings.hostEnv },
    permissions: gateOptions(settings),
    ...(settings.protect === undefined ? {} : { protectedPaths: settings.protect }),
    ...(settings.limits === undefined ? {} : { limits: settings.limits }),
  });
  return Promise.resolve({
    host: inProcess(host),
    rootAbsolute: MEMORY_ROOT,
    readOutside: (name) => Promise.resolve(host.fs.textAt(path.posix.join(MEMORY_OUTSIDE, name))),
    cleanup: () => host.dispose(),
  });
};

// ── Node ─────────────────────────────────────────────────────────────────────────────────────────────

/** Creates the fixture in a fresh temp folder: `<tmp>/project` (the root) and `<tmp>/outside`. */
export async function materialize(
  fixture: ConformanceFixture,
): Promise<{ readonly root: string; readonly outside: string; readonly base: string }> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'tool-host-conformance-'));
  const root = path.join(base, 'project');
  const outside = path.join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
  for (const [name, content] of Object.entries(fixture.outside)) await writeFile(path.join(outside, name), content);
  for (const [rel, content] of Object.entries(fixture.files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), content);
  }
  for (const [link, target] of Object.entries(fixture.symlinks)) {
    await symlink(typeof target === 'string' ? target : path.join(outside, target.outside), path.join(root, link));
  }
  if (fixture.git) {
    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    };
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Conformance');
    git('config', 'user.email', 'conformance@example.com');
    git('config', 'commit.gpgsign', 'false');
    git('add', '-A');
    git('commit', '-q', '-m', 'Initial commit');
  }
  return { root, outside, base };
}

function nodeEnv(settings: HostSettings): Record<string, string | undefined> {
  return { ...process.env, ...settings.hostEnv };
}

export const nodeFactory: HostFactory = async (fixture, settings) => {
  const { root, outside, base } = await materialize(fixture);
  const host = await createNodeToolHost({
    root,
    env: nodeEnv(settings),
    tests: { command: settings.testCommand },
    permissions: gateOptions(settings),
    ...(settings.protect === undefined ? {} : { protectedPaths: settings.protect }),
    ...(settings.limits === undefined ? {} : { limits: settings.limits }),
  });
  return {
    host: inProcess(host),
    rootAbsolute: host.fs.root,
    readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
    cleanup: async () => {
      await host.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};

// ── Rust ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The Rust host (src-tauri/tool-host, the desktop app's local mode) as a separate process: its `tool-host` binary
 * on stdio, configured by flags from the settings. The in-process parts of the suite go through the same binary:
 * the audit log is its JSONL file (`--audit`), "nobody to ask" is `--no-prompt`, and switching modes asks the
 * binary to validate the configuration (`--check-config`, which refuses `bypass` without `--allow-bypass`).
 */
export function rustFactory(binary: string): HostFactory {
  return async (fixture, settings) => {
    const { root, outside, base } = await materialize(fixture);
    const realRoot = await realpath(root);
    const audit = path.join(base, 'audit.jsonl');
    const config = [
      '--root',
      realRoot,
      ...(settings.allowBypass === true ? ['--allow-bypass'] : []),
      ...(settings.allow ?? []).flatMap((pattern) => ['--allow', pattern]),
      ...(settings.protect ?? []).flatMap((glob) => ['--protect', glob]),
      '--test-command',
      settings.testCommand,
      ...(settings.limits === undefined ? [] : ['--limits', JSON.stringify(settings.limits)]),
    ];
    const remote = await spawnToolHost(
      binary,
      [...config, '--mode', settings.mode, '--audit', audit, ...(settings.ask === undefined ? ['--no-prompt'] : [])],
      {
        env: rustEnv(settings),
        ...(settings.ask === undefined ? {} : { onPermission: settings.ask }),
      },
    );
    return {
      host: {
        hello: remote.hello,
        call: (call, context) => remote.call(call, context),
        subscribe: (listener) => remote.subscribe(listener),
        audit: () =>
          readFileSync(audit, { encoding: 'utf8', flag: 'a+' })
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as AuditEntry),
        setMode: (mode) => {
          const check = spawnSync(binary, [...config, '--mode', mode, '--check-config'], { encoding: 'utf8' });
          if (check.status !== 0) throw new Error(`the host refuses mode ${mode}: ${check.stderr.trim()}`);
        },
      },
      rootAbsolute: realRoot,
      readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
      cleanup: async () => {
        remote.close();
        await rm(base, { recursive: true, force: true });
      },
    };
  };
}

function rustEnv(settings: HostSettings): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...process.env, ...settings.hostEnv })) {
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** The Node host behind the wire: every call, event, cancel and permission request is a serialized frame. */
export const nodeWireFactory: HostFactory = async (fixture, settings) => {
  const { root, outside, base } = await materialize(fixture);
  const host = await createNodeToolHost({
    root,
    env: nodeEnv(settings),
    tests: { command: settings.testCommand },
    permissions: gateOptions({ ...settings, ask: undefined }),
    ...(settings.protect === undefined ? {} : { protectedPaths: settings.protect }),
    ...(settings.limits === undefined ? {} : { limits: settings.limits }),
  });
  const [hostSide, clientSide] = channelPair();
  serveToolHost(host, hostSide);
  const remote = await connectToolHost(clientSide, {
    ...(settings.ask === undefined ? {} : { onPermission: settings.ask }),
  });
  return {
    host: {
      hello: remote.hello,
      call: (call, context) => remote.call(call, context),
      subscribe: (listener) => remote.subscribe(listener),
    },
    rootAbsolute: host.fs.root,
    readOutside: (name) => readFile(path.join(outside, name), 'utf8').catch(() => null),
    cleanup: async () => {
      remote.close();
      await host.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};
