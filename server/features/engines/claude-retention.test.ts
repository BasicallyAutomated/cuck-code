/**
 * Claude Code keeps every conversation of this app's Claude accounts (2026-12-15, Sample-app). Claude Code deletes a conversation untouched for `cleanupPeriodDays` (default 30) each time
 * it starts; no account folder of this app set it, so the Sample-app chat's conversation, copied in from buildbox with its
 * old date, was deleted and the chat could only start fresh from a summary. Every account folder a run or a terminal
 * uses now says to keep them (`KEEP_TRANSCRIPT_DAYS`), set before Claude Code starts, the folder's other settings kept.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import type { EngineStart } from '@cuckcode/agent-runtime';
import { ClaudeCodeEngine, type SpawnFn } from './claude-code.ts';
import { KEEP_TRANSCRIPT_DAYS, keepClaudeTranscripts } from './claude-retention.ts';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const folder = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'claude-retention-'));
  dirs.push(dir);
  return dir;
};
const settingsOf = async (dir: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;

describe('Claude Code keeps the conversations of this app’s accounts', () => {
  it('a Claude Code run finds cleanupPeriodDays set in its account folder before claude starts', async () => {
    const home = await folder();
    let seenAtStart: unknown = 'not started';
    const fake: SpawnFn = (_command, _args, options) => {
      seenAtStart = (() => {
        try {
          return (
            JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as {
              cleanupPeriodDays?: unknown;
            }
          ).cleanupPeriodDays;
        } catch {
          return 'no settings.json';
        }
      })();
      return spawn(process.execPath, ['-e', ''], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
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
      mode: 'ask',
      accountId: 'a1',
      modelId: 'claude-opus-5-5',
      ledger: { kind: 'session', sessionId: 's1' } as unknown as EngineStart['ledger'],
      resumeId: null,
    };
    const controller = new AbortController();
    try {
      const handle = await engine.start(request, controller.signal);
      controller.abort();
      await engine.stop(handle, { force: true }).catch(() => undefined);
    } catch {
      // The stand-in ends without Claude Code's stream: only what it found at its start matters.
    }
    expect(seenAtStart).toBe(KEEP_TRANSCRIPT_DAYS);
  });

  it('keeps the folder’s other settings, and never lowers a longer setting', async () => {
    const dir = await folder();
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', cleanupPeriodDays: 7 }));
    await keepClaudeTranscripts(dir);
    expect(await settingsOf(dir)).toEqual({ theme: 'dark', cleanupPeriodDays: KEEP_TRANSCRIPT_DAYS });
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ cleanupPeriodDays: KEEP_TRANSCRIPT_DAYS * 2 }));
    await keepClaudeTranscripts(dir);
    expect(await settingsOf(dir)).toEqual({ cleanupPeriodDays: KEEP_TRANSCRIPT_DAYS * 2 });
  });

  it('a settings file it cannot read as JSON is left as it is (never overwritten)', async () => {
    const dir = await folder();
    await writeFile(join(dir, 'settings.json'), '{ not json');
    await keepClaudeTranscripts(dir);
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe('{ not json');
  });

  it('for any settings it had, the result keeps them and retains at least KEEP_TRANSCRIPT_DAYS', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(
          fc.string({ minLength: 1, maxLength: 8 }).filter((key) => key !== 'cleanupPeriodDays' && key !== '__proto__'),
          fc.jsonValue(),
          { maxKeys: 4 },
        ),
        fc.option(fc.integer({ min: 1, max: 100_000 }), { nil: undefined }),
        async (others, days) => {
          const dir = await folder();
          const before = { ...others, ...(days === undefined ? {} : { cleanupPeriodDays: days }) };
          await writeFile(join(dir, 'settings.json'), JSON.stringify(before));
          await keepClaudeTranscripts(dir);
          const after = await settingsOf(dir);
          const { cleanupPeriodDays, ...rest } = after;
          expect(rest).toEqual(JSON.parse(JSON.stringify(others)));
          expect(cleanupPeriodDays).toBe(Math.max(days ?? 0, KEEP_TRANSCRIPT_DAYS));
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('at start-up, every Claude account folder keeps its conversations', () => {
  it('sets each signed-in account folder, leaves a folder Claude Code never used, and goes on past one it cannot set', async () => {
    const { mkdir } = await import('node:fs/promises');
    const { keepAllClaudeTranscripts } = await import('./claude-retention.ts');
    const root = await folder();
    const org = '00000000-0000-4000-8000-000000000002';
    const signedIn = join(root, org, 'a1', 'config');
    const unused = join(root, org, 'a2', 'config');
    const broken = join(root, org, 'a3', 'config');
    for (const dir of [signedIn, unused, broken]) await mkdir(dir, { recursive: true });
    await writeFile(join(signedIn, '.claude.json'), '{}');
    await writeFile(join(broken, '.claude.json'), '{}');
    await mkdir(join(broken, 'settings.json')); // a folder where the file should be: it cannot be read or replaced
    const failed: string[] = [];
    const set = await keepAllClaudeTranscripts(root, (dir) => failed.push(dir));
    expect(set).toBe(1);
    expect(failed).toEqual([broken]);
    expect((await settingsOf(signedIn))['cleanupPeriodDays']).toBe(KEEP_TRANSCRIPT_DAYS);
    await expect(readFile(join(unused, 'settings.json'), 'utf8')).rejects.toThrow();
  });
});
