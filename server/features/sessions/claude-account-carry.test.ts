import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { carryResume, resumePlan, resumeRefused } from './claude-account-carry.ts';

function setup(withFile: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'carry-'));
  const configOf = (account: string) => join(root, account, 'config');
  const file = join(configOf('old'), 'projects', '-work-site', 'sess-1.jsonl');
  if (withFile) {
    mkdirSync(join(configOf('old'), 'projects', '-work-site'), { recursive: true });
    writeFileSync(file, '{"cwd":"/work/site"}\n');
  }
  const saved: string[] = [];
  const ports = {
    others: () => Promise.resolve([{ accountId: 'old', engineSessionId: 'sess-1' }]),
    configOf,
    save: (id: string) => Promise.resolve(void saved.push(id)),
  };
  return { ports, saved, file, copy: join(configOf('new'), 'projects', '-work-site', 'sess-1.jsonl') };
}

describe('an account switch carries the Claude Code resume', () => {
  it('copies the transcript, keeps the old one, and records the same id for the new account', async () => {
    const s = setup(true);
    expect(await carryResume(s.ports, 'new')).toBe('sess-1');
    expect(readFileSync(s.copy, 'utf8')).toBe('{"cwd":"/work/site"}\n');
    expect(existsSync(s.file)).toBe(true);
    expect(s.saved).toEqual(['sess-1']);
  });
  it('a missing transcript carries nothing (the turn falls back to the handoff)', async () => {
    const s = setup(false);
    expect(await carryResume(s.ports, 'new')).toBeNull();
    expect(s.saved).toEqual([]);
  });
});

describe('the conversation a turn continues (the chat’s account picked, or the project’s changed)', () => {
  const at = (root: string, account: string, ...rest: string[]) => join(root, account, 'config', ...rest);
  function world() {
    const root = mkdtempSync(join(tmpdir(), 'carry-plan-'));
    const configOf = (account: string) => at(root, account);
    const write = (account: string, rel: string[], text: string) => {
      mkdirSync(join(configOf(account), ...rel.slice(0, -1)), { recursive: true });
      writeFileSync(join(configOf(account), ...rel), text);
    };
    const saved: string[] = [];
    return {
      root,
      configOf,
      write,
      saved,
      ports: { configOf, save: (id: string) => Promise.resolve(void saved.push(id)) },
    };
  }

  it('a session that never ran on Claude Code starts fresh; one that ran here last resumes its own', async () => {
    const w = world();
    expect(await resumePlan([], 'a', w.ports)).toEqual({ kind: 'fresh' });
    expect(await resumePlan([{ accountId: 'a', engineSessionId: 's1' }], 'a', w.ports)).toEqual({
      kind: 'own',
      resumeId: 's1',
    });
    expect(w.saved).toEqual([]);
  });

  it('carries the NEWEST conversation, with what Claude Code keeps beside it, over this account’s older copy', async () => {
    const w = world();
    w.write('b', ['projects', '-w', 's1.jsonl'], 'newer\n');
    w.write('b', ['projects', '-w', 's1', 'subagents', 'agent-1.jsonl'], 'sub\n');
    w.write('b', ['projects', '-w', 's1', 'tool-results', 'r1.txt'], 'big\n');
    w.write('b', ['file-history', 's1', 'abc@v1'], 'before\n');
    w.write('b', ['todos', 's1-agent-s1.json'], '[]');
    w.write('b', ['todos', 'other-agent-x.json'], '[]');
    w.write('a', ['projects', '-w', 's1.jsonl'], 'older\n');
    const plan = await resumePlan(
      [
        { accountId: 'b', engineSessionId: 's1' },
        { accountId: 'a', engineSessionId: 's1' },
      ],
      'a',
      w.ports,
    );
    expect(plan).toEqual({ kind: 'carried', resumeId: 's1', from: 'b' });
    expect(readFileSync(join(w.configOf('a'), 'projects', '-w', 's1.jsonl'), 'utf8')).toBe('newer\n');
    expect(readFileSync(join(w.configOf('a'), 'projects', '-w', 's1', 'subagents', 'agent-1.jsonl'), 'utf8')).toBe(
      'sub\n',
    );
    expect(existsSync(join(w.configOf('a'), 'projects', '-w', 's1', 'tool-results', 'r1.txt'))).toBe(true);
    expect(existsSync(join(w.configOf('a'), 'file-history', 's1', 'abc@v1'))).toBe(true);
    expect(existsSync(join(w.configOf('a'), 'todos', 's1-agent-s1.json'))).toBe(true);
    expect(existsSync(join(w.configOf('a'), 'todos', 'other-agent-x.json'))).toBe(false);
    // Copied, not moved: the account it ran on keeps its own.
    expect(readFileSync(join(w.configOf('b'), 'projects', '-w', 's1.jsonl'), 'utf8')).toBe('newer\n');
    expect(w.saved).toEqual(['s1']);
  });

  it('a newest conversation that cannot be copied is lost, never replaced by an older one', async () => {
    const w = world();
    w.write('c', ['projects', '-w', 'old.jsonl'], 'old\n');
    const plan = await resumePlan(
      [
        { accountId: 'b', engineSessionId: 'gone' },
        { accountId: 'c', engineSessionId: 'old' },
      ],
      'a',
      w.ports,
    );
    expect(plan).toEqual({ kind: 'lost', from: 'b' });
    expect(w.saved).toEqual([]);
  });

  it('knows Claude Code’s refusals to resume a conversation', () => {
    expect(
      resumeRefused(
        'This conversation ran under organization 1234. Claude Code resumes the conversation only under that organization.',
      ),
    ).toBe(true);
    expect(resumeRefused('No conversation found with session ID: 5b0c2d7e')).toBe(true);
    expect(resumeRefused('Claude AI usage limit reached|1700000000')).toBe(false);
    expect(resumeRefused(null)).toBe(false);
  });
});
