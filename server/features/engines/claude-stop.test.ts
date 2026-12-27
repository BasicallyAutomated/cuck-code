/**
 * The person's Stop always wins on a Claude Code run (2026-12-08, the owner). The run's signal aborting (../sessions/live.ts › stopByPerson) is driven against the
 * real adapter around stand-in processes:
 *
 *  - a run whose signal aborted while it was still being started (before `claude` was spawned) ends `stopped` at once;
 *    on main the abort listener was added to an already aborted signal, never fired, and the run went on;
 *  - a run that honours Claude Code's interrupt is sent it (the answer and its tools end as Escape ends them), its stdin
 *    closes and it exits on its own: `stopped`, never killed;
 *  - a run that ignores the interrupt while a tool's process runs is forced within the bound, the tool's whole process
 *    tree with it (on main the tool's process outlived the killed `claude`).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineHandle, EngineStart } from '@cuckcode/agent-runtime';
import { ClaudeCodeEngine, type SpawnFn } from './claude-code.ts';

/** The bound a Stop is held to before the run is forced (~2–3 s, the owner's "immediately"). */
const STOP_GRACE_MS = 3_000;

const dirs: string[] = [];
const strays: number[] = [];
afterAll(async () => {
  for (const pid of strays) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone already
    }
  }
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Whether `pid` still runs (a zombie waiting for a container's init to reap it counts as gone). */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${String(pid)}/stat`, 'utf8'));
  } catch {
    return true;
  }
};

/** The adapter around `script` (a node program standing in for `claude`), in a folder of its own. */
async function engineAround(script: (home: string) => string) {
  const home = await mkdtemp(join(tmpdir(), 'claude-stop-'));
  dirs.push(home);
  const children: ChildProcess[] = [];
  const fake: SpawnFn = (_command, _args, options) => {
    const child = spawn(process.execPath, ['-e', script(home)], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    return child;
  };
  const engine = new ClaudeCodeEngine({
    binary: 'claude',
    signIns: {
      signIn: (accountId) => Promise.resolve({ kind: 'claude-config', accountId, configDir: home, homeDir: home }),
    },
    spawn: fake,
  });
  const request: EngineStart = {
    engine: 'claude-code',
    sessionId: 's1',
    root: home,
    mode: 'acceptEdits',
    accountId: 'a1',
    modelId: null,
    ledger: { kind: 'session', sessionId: 's1' } as unknown as EngineStart['ledger'],
    resumeId: null,
  };
  return { engine, request, home, children };
}

/** The run's end event, and how long it took from `from`. */
async function endOf(handle: EngineHandle, from: number): Promise<{ event: EngineEvent; ms: number }> {
  for await (const event of handle.events) if (event.type === 'ended') return { event, ms: Date.now() - from };
  throw new Error('the run said no end');
}

/** Waits for `path` to exist, by its own change (polling the file system), never a fixed wait. */
async function appears(path: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`${path} never appeared`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('Stop on a Claude Code run', () => {
  it('a run whose signal aborted while it was being started ends stopped at once', async () => {
    const { engine, request, children } = await engineAround(() => 'setTimeout(()=>{},30000);');
    const controller = new AbortController();
    controller.abort(new Error('stopped by the person'));
    const from = Date.now();
    const handle = await engine.start(request, controller.signal);
    const { event, ms } = await endOf(handle, from);
    expect(event).toMatchObject({ type: 'ended', reason: 'stopped' });
    expect(ms).toBeLessThan(STOP_GRACE_MS + 2_000);
    for (const child of children) expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  }, 20_000);

  it('a run that honours the interrupt is interrupted, its stdin closed, and it exits on its own', async () => {
    const { engine, request, home, children } = await engineAround(
      (dir) =>
        `const fs=require('fs');let buf='';process.stdin.on('data',(d)=>{buf+=d;fs.writeFileSync(${JSON.stringify(join(dir, 'stdin.jsonl'))},buf);});` +
        `process.stdin.on('end',()=>process.exit(0));fs.writeFileSync(${JSON.stringify(join(dir, 'up'))},'');setTimeout(()=>{},30000);`,
    );
    const controller = new AbortController();
    const handle = await engine.start(request, controller.signal);
    await appears(join(home, 'up'));
    const from = Date.now();
    controller.abort(new Error('stopped by the person'));
    const { event, ms } = await endOf(handle, from);
    expect(event).toMatchObject({ type: 'ended', reason: 'stopped' });
    expect(ms).toBeLessThan(STOP_GRACE_MS);
    const lines = (await readFile(join(home, 'stdin.jsonl'), 'utf8')).trim().split('\n');
    expect(lines.map((line) => (JSON.parse(line) as { request?: { subtype?: string } }).request?.subtype)).toContain(
      'interrupt',
    );
    // It ended on its own: not killed.
    expect(children[0]?.signalCode).toBeNull();
  }, 20_000);

  it('a run that ignores the interrupt while a tool runs is forced within the bound, the tool with it', async () => {
    const { engine, request, home } = await engineAround(
      (dir) =>
        `const {spawn}=require('child_process');const fs=require('fs');` +
        `const tool=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore'});` +
        `fs.writeFileSync(${JSON.stringify(join(dir, 'tool.pid'))},String(tool.pid));` +
        `process.on('SIGTERM',()=>{});process.stdin.resume();setTimeout(()=>{},60000);`,
    );
    const controller = new AbortController();
    const handle = await engine.start(request, controller.signal);
    await appears(join(home, 'tool.pid'));
    const toolPid = Number(await readFile(join(home, 'tool.pid'), 'utf8'));
    strays.push(toolPid);
    expect(alive(toolPid)).toBe(true);
    const from = Date.now();
    controller.abort(new Error('stopped by the person'));
    const { event, ms } = await endOf(handle, from);
    expect(event).toMatchObject({ type: 'ended', reason: 'stopped' });
    expect(ms).toBeLessThan(STOP_GRACE_MS + 2_000);
    // The tool's process went with it (its process group was killed), not left running on its own.
    const deadline = Date.now() + 2_000;
    while (alive(toolPid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(alive(toolPid)).toBe(false);
  }, 20_000);
});
