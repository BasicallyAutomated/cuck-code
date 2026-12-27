/**
 * Proof (2026-11-24): a Claude Code turn is handed what the session's own agent did without it
 * (./claude-handoff.ts), through a stand-in summariser. A tiny host below does what ./on-claude-code.ts does around
 * `handoffSection`: the first turn on Claude Code has no resume id, a later one resumes and has seen the session
 * through its own last turn; the prompt is `turnMessage` over the section.
 */
import { describe, expect, it } from 'vitest';
import type { Turn } from '@cuckcode/agent-runtime';
import { handoffSection, unseenTurns, type HandoffPorts } from './claude-handoff.ts';
import { turnMessage } from './claude-turn.ts';

const turn = (id: string, input: string, reply: string): Turn => ({
  id,
  sessionId: 's1',
  status: 'done',
  input,
  steps: [
    {
      kind: 'model',
      index: 0,
      text: reply,
      toolCalls: [],
      stopReason: 'end_turn',
      modelId: null,
      tier: null,
    },
  ],
  startedAt: 1,
  endedAt: 2,
  error: null,
});

/** The session as the host sees it: its turns, Claude Code's last seen one, the summaries kept, the calls made. */
function host(options: { carry?: boolean; summariserFails?: boolean } = {}) {
  const turns: Turn[] = [];
  const cache = new Map<string, string>();
  const requests: string[] = [];
  let seen: string | null = null;
  let resumable = false;
  const prompts: string[] = [];
  return {
    turns,
    requests,
    prompts,
    native: (id: string, input: string, reply: string) => turns.push(turn(id, input, reply)),
    /** A turn on Claude Code: builds its first prompt, then ends (seen through it). */
    async onClaude(id: string, input: string): Promise<string> {
      const ports: HandoffPorts = {
        turns: [...turns],
        seenThrough: seen,
        fresh: !resumable,
        cached: (key) => Promise.resolve(cache.get(key) ?? null),
        keep: (key, summary) => Promise.resolve(void cache.set(key, summary)),
        summarise: (request) => {
          requests.push(request);
          return Promise.resolve(options.summariserFails === true ? null : `SUMMARY(${String(requests.length)})`);
        },
      };
      const section = options.carry === false ? null : await handoffSection(ports, new AbortController().signal);
      const prompt = turnMessage(input, { sections: section === null ? [] : [section], recalled: null });
      prompts.push(prompt);
      turns.push(turn(id, input, `claude answered ${input}`));
      seen = id;
      resumable = true;
      return prompt;
    },
  };
}

const many = (h: ReturnType<typeof host>, from: number, to: number) => {
  for (let i = from; i <= to; i++)
    h.native(`n${String(i)}`, `native question ${String(i)} ${'x'.repeat(2500)}`, `native answer ${String(i)}`);
};

describe('carrying a session into Claude Code', () => {
  it('hands the first Claude Code prompt a summary and the verbatim tail; the resumed next turn carries none', async () => {
    const h = host();
    many(h, 1, 8);
    const first = await h.onClaude('c1', 'continue please');
    expect(first).toContain("Earlier in this session (run by Cuck Code's own agent)");
    expect(first).toContain('SUMMARY(1)');
    expect(first).toContain('native answer 8');
    expect(first).not.toContain('native answer 1\n');
    expect(first.endsWith('continue please')).toBe(true);
    const second = await h.onClaude('c2', 'and then');
    expect(second).not.toContain('Earlier in this session');
    expect(second).toBe('and then');
  });

  it('after native turns in between, the next Claude Code turn gets a handoff covering only those', async () => {
    const h = host();
    h.native('n1', 'hello', 'hi');
    await h.onClaude('c1', 'one');
    h.native('n2', 'between question', 'between answer');
    const back = await h.onClaude('c2', 'two');
    expect(back).toContain('between question');
    expect(back).toContain('between answer');
    expect(back).not.toContain('hello');
    expect(back).not.toContain('claude answered one');
    expect(back).not.toContain('SUMMARY');
  });

  it('makes a summary once per range of turns', async () => {
    const h = host();
    many(h, 1, 8);
    const ports = (): HandoffPorts => ({
      turns: h.turns,
      seenThrough: null,
      fresh: true,
      cached: () => Promise.resolve(null),
      keep: () => Promise.resolve(),
      summarise: () => Promise.resolve('S'),
    });
    expect(await handoffSection(ports(), new AbortController().signal)).not.toBeNull();
    await h.onClaude('c1', 'a');
    await h.onClaude('c1b', 'a'); // resumed: no second summary request
    expect(h.requests).toHaveLength(1);
  });

  it('with the setting off sends none', async () => {
    const h = host({ carry: false });
    many(h, 1, 8);
    expect(await h.onClaude('c1', 'go')).toBe('go');
  });

  it('a failed summariser leaves the verbatim tail and says so in one line', async () => {
    const h = host({ summariserFails: true });
    many(h, 1, 8);
    const prompt = await h.onClaude('c1', 'go');
    expect(prompt).toContain('A summary of the earlier turns could not be made');
    expect(prompt).toContain('native answer 8');
    expect(prompt).not.toContain('SUMMARY');
  });

  it('knows which turns are unseen', () => {
    const t = [turn('a', 'q', 'r'), turn('b', 'q', 'r')];
    expect(unseenTurns(t, null, true)).toHaveLength(2);
    expect(unseenTurns(t, 'a', false).map((x) => x.id)).toEqual(['b']);
    expect(unseenTurns(t, null, false)).toHaveLength(0);
  });
});
