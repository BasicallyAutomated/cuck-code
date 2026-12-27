import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RuntimeEvent, Step } from '@cuckcode/agent-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import {
  AgentFileEvents,
  changesFiles,
  FileEventDebounce,
  isIgnoredPath,
  stepPath,
  watchFolder,
} from './agent-file-events.ts';

const services = { log: { warn: () => undefined } } as unknown as AppServices;
const owner = { userId: 'u', orgId: null };

const toolStep = (name: string, input: unknown, ok = true): RuntimeEvent => {
  const step: Step = {
    kind: 'tool',
    index: 0,
    call: { id: 'c', name, input },
    outcome: ok ? { ok: true, value: {} } : { ok: false, reason: 'refused', message: 'no' },
    decision: 'mode',
    durationMs: 1,
  };
  return { type: 'step', turnId: 't', step };
};

describe('agent file events', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a write_file step emits one debounced event with the path', async () => {
    const sent: (readonly string[])[] = [];
    const events = new AgentFileEvents(services, owner, 's', (paths) => sent.push(paths));
    await events.ready;
    events.observe(toolStep('write_file', { path: 'src/new.ts', content: 'x' }));
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([['src/new.ts']]);
    events.stop();
  });

  it('a burst of writes is one event', async () => {
    const sent: (readonly string[])[] = [];
    const events = new AgentFileEvents(services, owner, 's', (paths) => sent.push(paths));
    await events.ready;
    for (const path of ['a.ts', 'b.ts', 'c.ts']) events.observe(toolStep('edit_file', { path }));
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([['a.ts', 'b.ts', 'c.ts']]);
    events.stop();
  });

  it('a command step refreshes the whole tree (paths: [])', async () => {
    const sent: (readonly string[])[] = [];
    const events = new AgentFileEvents(services, owner, 's', (paths) => sent.push(paths));
    await events.ready;
    events.observe(toolStep('run_command', { command: 'npm create vite' }));
    events.observe(toolStep('write_file', { path: 'a.ts' }));
    vi.advanceTimersByTime(300);
    expect(sent).toEqual([[]]);
    events.stop();
  });

  it('negative control: a read-only tool and a refused write emit nothing', async () => {
    const sent: (readonly string[])[] = [];
    const events = new AgentFileEvents(services, owner, 's', (paths) => sent.push(paths));
    await events.ready;
    events.observe(toolStep('read_file', { path: 'a.ts' }));
    events.observe(toolStep('grep', { pattern: 'x' }));
    events.observe(toolStep('write_file', { path: 'a.ts' }, false));
    events.stop();
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
  });

  it('stopping flushes what is pending at once', async () => {
    const sent: (readonly string[])[] = [];
    const events = new AgentFileEvents(services, owner, 's', (paths) => sent.push(paths));
    await events.ready;
    events.observe(toolStep('write_file', { path: 'a.ts' }));
    events.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([['a.ts']]);
  });

  it('names which tools change files, and paths inside the project', () => {
    expect(changesFiles('Write')).toBe(true);
    expect(changesFiles('Bash')).toBe(true);
    expect(changesFiles('read_file')).toBe(false);
    expect(stepPath('/p', 'Write', { target: '/p/src/a.ts' })).toBe('src/a.ts');
    expect(stepPath('/p', 'Write', { target: '/elsewhere/a.ts' })).toBeNull();
    expect(stepPath('/p', 'write_file', { path: './a.ts' })).toBe('a.ts');
    expect(isIgnoredPath('node_modules/x/y.js')).toBe(true);
    expect(isIgnoredPath('src/a.ts')).toBe(false);
  });

  it('debounce: a whole-tree request wins over precise paths', () => {
    const sent: (readonly string[])[] = [];
    const debounce = new FileEventDebounce((paths) => sent.push(paths), 10);
    debounce.note('a');
    debounce.note(null);
    vi.advanceTimersByTime(20);
    expect(sent).toEqual([[]]);
  });
});

describe('while a command runs (fs.watch)', () => {
  it('announces a file written in the folder and ignores node_modules', async () => {
    vi.useRealTimers();
    const dir = await mkdtemp(join(tmpdir(), 'live-tree-'));
    const seen: (string | null)[] = [];
    try {
      await mkdir(join(dir, 'node_modules'));
      const watcher = watchFolder(dir, (path) => seen.push(path));
      expect(watcher).not.toBeNull();
      await writeFile(join(dir, 'node_modules', 'ignored.js'), 'x');
      await writeFile(join(dir, 'x.txt'), 'x');
      await vi.waitFor(() => {
        expect(seen).toContain('x.txt');
      });
      expect(seen.some((path) => path?.startsWith('node_modules') === true)).toBe(false);
      watcher?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('announces a file in a nested folder and one made during the turn, and never walks ignored folders', async () => {
    vi.useRealTimers();
    const dir = await mkdtemp(join(tmpdir(), 'live-tree-'));
    const seen: (string | null)[] = [];
    try {
      await mkdir(join(dir, 'src', 'deep'), { recursive: true });
      await mkdir(join(dir, 'node_modules', 'pkg', 'lib'), { recursive: true });
      await mkdir(join(dir, '.git', 'objects'), { recursive: true });
      const watcher = watchFolder(dir, (path) => seen.push(path));
      // The root, src and src/deep: never node_modules or .git (nor anything under them).
      await vi.waitFor(() => {
        expect(watcher?.folders()).toBe(3);
      });
      await writeFile(join(dir, 'src', 'deep', 'a.ts'), 'x');
      await vi.waitFor(() => {
        expect(seen).toContain('src/deep/a.ts');
      });
      await mkdir(join(dir, 'src', 'made-later'));
      await vi.waitFor(() => {
        expect(watcher?.folders()).toBe(4);
      });
      await writeFile(join(dir, 'src', 'made-later', 'b.ts'), 'x');
      await vi.waitFor(() => {
        expect(seen).toContain('src/made-later/b.ts');
      });
      watcher?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('stops at its folder cap', async () => {
    vi.useRealTimers();
    const dir = await mkdtemp(join(tmpdir(), 'live-tree-'));
    try {
      for (const name of ['a', 'b', 'c', 'd', 'e']) await mkdir(join(dir, name));
      const watcher = watchFolder(dir, () => undefined, 3);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(watcher?.folders()).toBe(3);
      watcher?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // 2026-11-28: fs.watch(dir, { recursive: true }) walked and stat-ed the whole tree synchronously on Linux (node_modules
  // too) and held the server 10–16 s at the start of every turn on a large project.
  it('sets up without blocking, however much sits in node_modules', async () => {
    vi.useRealTimers();
    const dir = await mkdtemp(join(tmpdir(), 'live-tree-'));
    try {
      for (let pkg = 0; pkg < 300; pkg += 1) {
        const folder = join(dir, 'node_modules', `pkg-${String(pkg)}`, 'lib');
        await mkdir(folder, { recursive: true });
        for (let file = 0; file < 10; file += 1) await writeFile(join(folder, `f${String(file)}.js`), 'x');
      }
      const started = performance.now();
      const watcher = watchFolder(dir, () => undefined);
      expect(performance.now() - started).toBeLessThan(25);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(watcher?.folders()).toBe(1);
      watcher?.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
