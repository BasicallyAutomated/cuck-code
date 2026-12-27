/**
 * The in-memory tool host: the full protocol over a virtual file system, a fake shell, a small git and a
 * rule-based test runner. Environment-neutral (a browser worker runs it as the mock backend's sandbox; Node runs
 * it for the CLI's `--mock` mode and the conformance suite).
 */
import { createToolHost, type ToolHostOptions } from '../host/dispatch.ts';
import type { ToolHost } from '../host/types.ts';
import { MemoryFs, type MemoryEntry } from './fs.ts';
import { MemoryGit, type MemoryGitOptions } from './git.ts';
import { MemoryPtyAdapter, MemoryShell } from './shell.ts';
import { MemoryStats, type MemoryStatsOptions } from './stats.ts';
import { MemoryTestAdapter, type MemoryTestOptions } from './tests.ts';

export { MemoryFs, type MemoryEntry, type MemoryFsOptions } from './fs.ts';
export { MemoryStats, type MemoryStatsOptions } from './stats.ts';
export { MemoryGit, type MemoryGitOptions } from './git.ts';
export { MemoryShell, MemoryPtyAdapter, splitCommandLine } from './shell.ts';
export {
  MemoryTestAdapter,
  evaluateRules,
  formatReport,
  type MemoryTestOptions,
  type MemoryTestRule,
} from './tests.ts';

export interface MemoryToolHostOptions extends Partial<
  Pick<ToolHostOptions, 'limits' | 'permissions' | 'protectedPaths' | 'audit' | 'newId'>
> {
  readonly files?: Readonly<Record<string, MemoryEntry>>;
  /** Entries outside the root (absolute virtual paths), for escape tests. */
  readonly outside?: Readonly<Record<string, MemoryEntry>>;
  /** Default `/workspace`. */
  readonly root?: string;
  /** A repository with the files as its first commit (default: none, git tools unsupported). */
  readonly git?: MemoryGitOptions | boolean;
  readonly tests?: MemoryTestOptions;
  /** The numbers `sys.stats` answers (defaults to a small fixed machine). */
  readonly stats?: MemoryStatsOptions;
  /** The environment commands start from (scrubbed like a real one). */
  readonly env?: Readonly<Record<string, string>>;
  readonly envPassthrough?: readonly string[];
  readonly now?: () => number;
}

export interface MemoryToolHost extends ToolHost {
  readonly fs: MemoryFs;
  readonly git: MemoryGit | null;
}

export function createMemoryToolHost(options: MemoryToolHostOptions = {}): MemoryToolHost {
  const now = options.now ?? Date.now;
  const fs = new MemoryFs(options.files ?? {}, {
    ...(options.root === undefined ? {} : { root: options.root }),
    ...(options.outside === undefined ? {} : { outside: options.outside }),
    now,
  });
  const git =
    options.git === undefined || options.git === false
      ? null
      : new MemoryGit(fs, { now, ...(options.git === true ? {} : options.git) });
  const tests = options.tests ? new MemoryTestAdapter(fs, options.tests) : undefined;
  const shell = new MemoryShell({ fs, ...(git ? { git } : {}), ...(tests ? { tests } : {}) });
  const host = createToolHost({
    name: 'memory-tool-host',
    version: '1.0.0',
    platform: 'memory',
    backend: {
      fs,
      processes: shell,
      pty: new MemoryPtyAdapter(shell),
      ...(git ? { git } : {}),
      ...(tests ? { tests } : {}),
      stats: new MemoryStats(options.stats, now),
    },
    paths: { rootAbsolute: fs.root },
    env: {
      host: options.env ?? { PATH: '/usr/bin:/bin', HOME: '/home/dev', LANG: 'C.UTF-8' },
      ...(options.envPassthrough === undefined ? {} : { passthrough: options.envPassthrough }),
    },
    now,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
    ...(options.protectedPaths === undefined ? {} : { protectedPaths: options.protectedPaths }),
    ...(options.audit === undefined ? {} : { audit: options.audit }),
    ...(options.newId === undefined ? {} : { newId: options.newId }),
  });
  return Object.assign(host, { fs, git });
}
