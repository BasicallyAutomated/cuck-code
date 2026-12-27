/** A5.15 the queue, side questions, feedback, release notes and the environment reference. */
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_VARIABLES, coveredSuffixes, envSuffixesIn, formatEnvReference } from '../../src/features/envref.ts';
import {
  feedbackBody,
  latestReleases,
  readChangelog,
  redactSecrets,
  saveFeedback,
} from '../../src/features/feedback.ts';
import { afterTurn, MAX_QUEUED, MessageQueue } from '../../src/features/queue.ts';
import { sideQuestion, sideQuestionPrompt } from '../../src/features/side.ts';
import { readFileSync, readdirSync } from 'node:fs';

describe('queued messages', () => {
  it('goes in order, one at a time, and refuses past the limit', () => {
    const queue = new MessageQueue();
    expect(queue.push('a')).toBe(1);
    expect(queue.push('b')).toBe(2);
    expect(afterTurn(queue, 'completed')).toEqual({ next: 'a', dropped: 0 });
    expect(afterTurn(queue, 'error')).toEqual({ next: 'b', dropped: 0 });
    expect(afterTurn(queue, 'completed')).toEqual({ next: null, dropped: 0 });
    for (let index = 0; index < MAX_QUEUED; index++) queue.push(String(index));
    expect(queue.push('one too many')).toBeNull();
  });

  it('a turn the person stopped drops the line instead of sending it', () => {
    const queue = new MessageQueue();
    queue.push('a');
    queue.push('b');
    expect(afterTurn(queue, 'stopped')).toEqual({ next: null, dropped: 2 });
    expect(queue.size).toBe(0);
  });
});

describe('side questions', () => {
  const transcript = Array.from({ length: 10 }, (_, index) => ({
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    text: `line ${String(index)}`,
  }));

  it('tells the answer only the last of the conversation, and says nothing can change', () => {
    const prompt = sideQuestionPrompt(transcript, 'what was that?');
    expect(prompt).toContain('line 9');
    expect(prompt).not.toContain('line 3');
    expect(prompt).toContain('Side question: what was that?');
    expect(prompt).toContain('cannot read files, run anything or change anything');
  });

  it('answers, and reports a failure or an empty answer', async () => {
    expect(await sideQuestion({ ask: () => Promise.resolve({ text: ' yes ', error: null }) }, transcript, 'q')).toEqual(
      { kind: 'answer', text: 'yes' },
    );
    expect(await sideQuestion({ ask: () => Promise.resolve({ text: '', error: 'down' }) }, transcript, 'q')).toEqual({
      kind: 'failed',
      reason: 'down',
    });
    expect(await sideQuestion({ ask: () => Promise.resolve({ text: '  ', error: null }) }, transcript, 'q')).toEqual({
      kind: 'failed',
      reason: 'empty answer',
    });
  });
});

describe('feedback and release notes', () => {
  const facts = { version: '0.1.0', platform: 'linux x64', node: '24', mode: 'ask', model: null, server: 'local' };
  const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123';

  it('saves a private file with the facts, and blanks anything shaped like a key', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'fb-'));
    try {
      const file = await saveFeedback(
        dir,
        `The star is broken. My key is ${KEY} and Bearer abcdefghijklmnop12345678`,
        facts,
        new Date('2026-11-18T10:00:00Z'),
      );
      const body = await readFile(file, 'utf8');
      expect(body).toContain('The star is broken.');
      expect(body).toContain('Version: 0.1.0');
      expect(body).not.toContain(KEY);
      expect(body).not.toContain('abcdefghijklmnop12345678');
      if (process.platform !== 'win32') expect((await stat(file)).mode & 0o077).toBe(0);
      expect(file).toContain(path.join(dir, 'feedback'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('NEGATIVE CONTROL: without the redaction the key would be in the file', () => {
    expect(`x ${KEY}`).toContain(KEY);
    expect(redactSecrets(`x ${KEY}`)).not.toContain(KEY);
    expect(feedbackBody('plain', facts, new Date(0))).toContain('plain');
  });

  it('release notes are the newest sections of the changelog', async () => {
    const log = '# Changelog\n\nintro\n\n## 0.3.0 — x\n\nthree\n\n## 0.2.0 — y\n\ntwo\n\n## 0.1.0 — z\n\none\n';
    expect(latestReleases(log, 2)).toBe('## 0.3.0 — x\n\nthree\n\n## 0.2.0 — y\n\ntwo');
    expect(latestReleases('no sections', 2)).toBeNull();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cl-'));
    try {
      await writeFile(path.join(dir, 'CHANGELOG.md'), log);
      expect(await readChangelog(path.join(dir, 'a', 'b'))).toBe(log);
      expect(await readChangelog(path.join(dir, 'a', 'b'))).not.toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the environment reference', () => {
  const sources = (folder: string): string[] =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
      .map((name) => readFileSync(path.join(folder, name), 'utf8'));

  it('lists every variable the CLI reads through envName (the table cannot fall behind the code)', () => {
    const used = new Set(sources(path.join(import.meta.dirname, '../../src')).flatMap(envSuffixesIn));
    expect(used.size).toBeGreaterThan(5);
    const covered = coveredSuffixes();
    expect([...used].filter((suffix) => !covered.has(suffix))).toEqual([]);
    // NEGATIVE CONTROL: a variable the code reads and the table lacks is found.
    expect([...new Set([...used, 'NEW_THING'])].filter((suffix) => !covered.has(suffix))).toEqual(['NEW_THING']);
  });

  it('shows set or not set and never a value', () => {
    const text = formatEnvReference({ CUCK_CODE_ANTHROPIC_API_KEY: 'sk-secret-value', NO_COLOR: '1' }, 'CUCK_CODE');
    expect(text).not.toContain('sk-secret-value');
    expect(text).toMatch(/CUCK_CODE_ANTHROPIC_API_KEY\s+set\s/);
    expect(text).toMatch(/CUCK_CODE_SERVER\s+not set/);
    expect(text.split('\n')).toHaveLength(ENV_VARIABLES.length);
  });

  it('lists the Fireworks and OpenAI-compatible keys and bases beside Anthropic', () => {
    const text = formatEnvReference({ FIREWORKS_API_KEY: 'fw-secret-value' }, 'CUCK_CODE');
    expect(text).not.toContain('fw-secret-value');
    expect(text).toMatch(/^FIREWORKS_API_KEY\s+set\s/m);
    for (const name of ['FIREWORKS_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL']) {
      expect(text).toMatch(new RegExp(`^${name}\\s+not set`, 'm'));
    }
  });
});
