/** A5.15 the custom status line: the command gets the session as JSON and its first line is shown. */
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  cleanStatusLine,
  renderStatusLine,
  shellExec,
  statusLineJson,
  StatusLineRunner,
  type StatusExec,
  type StatusLineData,
} from '../../src/features/statusline.ts';

const DATA: StatusLineData = {
  version: '1.2.3',
  sessionId: 's1',
  model: 'm',
  mode: 'ask',
  projectDir: '/p',
  currentDir: tmpdir(),
  inputTokens: 10,
  outputTokens: 20,
  costUsd: 0.5,
};

describe('status line', () => {
  it('hands the command the session as JSON on stdin and shows its first line', async () => {
    let seen = '';
    const exec: StatusExec = (_command, stdin) => {
      seen = stdin;
      return Promise.resolve({ code: 0, stdout: '\nmain · 10 tokens\nsecond line\n' });
    };
    expect(await renderStatusLine('x', DATA, exec)).toBe('main · 10 tokens');
    expect(JSON.parse(seen)).toMatchObject({ session_id: 's1', model: { id: 'm' }, cost: { total_cost_usd: 0.5 } });
    expect(statusLineJson(DATA)).toBe(seen);
  });

  it('keeps colours, drops other escape sequences (title, cursor moves) and control characters', () => {
    expect(cleanStatusLine('\u001b[31mred\u001b[0m')).toBe('\u001b[31mred\u001b[0m');
    expect(cleanStatusLine('\u001b]0;title\u0007hi\u001b[2Jx\u0007')).toBe('hix');
  });

  it('a failing, silent or throwing command leaves the built-in line (null)', async () => {
    expect(await renderStatusLine('x', DATA, () => Promise.resolve({ code: 1, stdout: 'boom' }))).toBeNull();
    expect(await renderStatusLine('x', DATA, () => Promise.resolve({ code: 0, stdout: '  \n' }))).toBeNull();
    expect(await renderStatusLine('x', DATA, () => Promise.reject(new Error('gone')))).toBeNull();
  });

  it('runs a real shell command with the JSON on stdin, and kills one that hangs', async () => {
    const real = await renderStatusLine(
      `node -e "process.stdin.on('data',d=>console.log('model='+JSON.parse(d).model.id))"`,
      DATA,
      shellExec,
      15_000,
    );
    expect(real).toBe('model=m');
    const started = Date.now();
    expect(await renderStatusLine('sleep 5', DATA, shellExec, 300)).toBeNull();
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('the runner runs once per distinct input and tells when the line changed', async () => {
    let runs = 0;
    let changes = 0;
    const runner = new StatusLineRunner(
      'x',
      () => Promise.resolve({ code: 0, stdout: `run ${String(++runs)}` }),
      () => {
        changes++;
      },
    );
    runner.update(DATA);
    runner.update(DATA);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runs).toBe(1);
    expect(runner.line).toBe('run 1');
    runner.update({ ...DATA, inputTokens: 11 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runner.line).toBe('run 2');
    expect(changes).toBe(2);
  });
});
