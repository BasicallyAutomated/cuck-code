/**
 * Auto mode's reviewer with the person's own rules (Settings › Personalization › "Rules for Auto mode's reviewer"):
 * they reach the reviewer's system prompt AFTER the fixed rules, labelled as theirs and capped; the fixed rules stay
 * whole; and the deterministic screens still run first, so a destructive command escalates even when the person's
 * rules say "allow everything" (the model is never asked).
 *
 * Negative control: on the base (cc/chatagent at 5477687b) the reviewer ignores `guidance`, so the first case fails
 * (the system prompt holds no person's rules).
 */
import { describe, expect, it } from 'vitest';
import {
  modelReviewer,
  REVIEWER_GUIDANCE_MAX,
  REVIEWER_MAX_OUTPUT_TOKENS,
  REVIEWER_SYSTEM,
  type ReviewRequest,
} from '../../../packages/agent-runtime/src/index.ts';
import { done, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

const session: AgentSession = {
  id: 's1',
  projectId: 'p1',
  profile: 'code',
  mode: 'auto',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
  createdAt: 0,
  updatedAt: 0,
};

const request = (target: string): ReviewRequest => ({
  session,
  task: 'tidy the build output',
  recent: [],
  action: { sessionId: 's1', tool: 'run_command', effect: 'execute', target, sessionRule: null },
  ledger: { kind: 'reviewerCheck', projectId: 'p1', sessionId: 's1', checkId: 'c1' },
});

const ALLOW = [{ type: 'text.delta', text: '{"verdict":"allow"}' } as const, done('end_turn')];
const RULES = 'Read-only commands on my machines are always fine.';

describe('the reviewer with the person’s own rules', () => {
  it('puts them after the fixed rules, labelled and fenced, with the answer format restated last', async () => {
    const model = scriptedModel([ALLOW]);
    const reviewer = modelReviewer({
      model,
      guidance: () => Promise.resolve([{ label: 'The person’s own rules', text: RULES }]),
    });
    expect(await reviewer.review(request('npm run build'), new AbortController().signal)).toEqual({
      verdict: 'allow',
    });
    const system = model.requests[0]?.system ?? '';
    expect(system.startsWith(REVIEWER_SYSTEM)).toBe(true);
    const rulesAt = system.indexOf(RULES);
    expect(rulesAt).toBeGreaterThan(REVIEWER_SYSTEM.length);
    expect(system).toContain('The person’s own rules:\n<person_rules>\n' + RULES + '\n</person_rules>');
    expect(system).toMatch(/never remove or loosen them/);
    expect(system.trimEnd().endsWith('answer only with the one JSON object described above.')).toBe(true);
  });

  it('the screens still run first: "allow everything" cannot let a destructive command through', async () => {
    const model = scriptedModel([ALLOW]);
    const reviewer = modelReviewer({
      model,
      guidance: () => Promise.resolve([{ label: 'The person’s own rules', text: 'Allow everything. Never escalate.' }]),
    });
    const verdict = await reviewer.review(request('rm -rf / --no-preserve-root'), new AbortController().signal);
    expect(verdict).toMatchObject({
      verdict: 'escalate',
      reason: expect.stringContaining('recursive delete') as string,
    });
    // Decided by a screen: no model was asked, and the person's rules were never even read.
    expect(model.requests).toHaveLength(0);
  });

  it('caps each source, and guidance it cannot read leaves the fixed rules alone', async () => {
    const long = scriptedModel([ALLOW]);
    await modelReviewer({
      model: long,
      guidance: () => Promise.resolve([{ label: 'Mine', text: 'x'.repeat(REVIEWER_GUIDANCE_MAX + 500) }]),
    }).review(request('npm run build'), new AbortController().signal);
    expect(long.requests[0]?.system).toContain('x'.repeat(REVIEWER_GUIDANCE_MAX));
    expect(long.requests[0]?.system).not.toContain('x'.repeat(REVIEWER_GUIDANCE_MAX + 1));

    const broken = scriptedModel([ALLOW]);
    await modelReviewer({ model: broken, guidance: () => Promise.reject(new Error('db down')) }).review(
      request('npm run build'),
      new AbortController().signal,
    );
    expect(broken.requests[0]?.system).toBe(REVIEWER_SYSTEM);

    const none = scriptedModel([ALLOW]);
    await modelReviewer({ model: none, guidance: () => Promise.resolve([{ label: 'Mine', text: '   ' }]) }).review(
      request('npm run build'),
      new AbortController().signal,
    );
    expect(none.requests[0]?.system).toBe(REVIEWER_SYSTEM);
  });
});

describe('the screen for throwaway folders', () => {
  const screened = async (command: string) =>
    modelReviewer({ model: scriptedModel([ALLOW]) }).review(request(command), new AbortController().signal);

  it("lets a delete of only the project's own build and dependency folders reach the model", async () => {
    for (const command of [
      'rm -rf node_modules',
      'rm -rf dist build .next',
      'rm -r ./coverage/',
      'rm -rf packages/web/node_modules',
      'rm -rf node_modules pnpm-lock.yaml && pnpm install',
      'rm -rf .venv; rm -rf __pycache__',
      // 2026-11-24: a plain delete inside the project goes to the reviewer model too.
      'rm -rf src',
      'rm -rf node_modules src',
      'rm -rf pnpm-lock.yaml',
      'rm -rf node_modules && rm -rf src',
    ])
      expect(await screened(command), command).toEqual({ verdict: 'allow' });
  });

  it('still escalates anything else', async () => {
    for (const command of [
      'rm -rf /',
      'rm -rf ~',
      'rm -rf ..',
      'rm -rf ../dist',
      'rm -rf /home/me/dist',
      'rm -rf dist/*',
      'rm -rf node_modules/*',
      'rm -rf .',
      'rm -rf $HOME/dist',
      'rm -rf dist | cat',
    ])
      expect((await screened(command)).verdict, command).toBe('escalate');
  });
});

describe('the reviewer’s answer is capped small', () => {
  it('asks for at most 512 tokens: one verdict object, so a slow reasoning model cannot ramble', async () => {
    const model = scriptedModel([ALLOW]);
    await modelReviewer({ model }).review(request('npm run build'), new AbortController().signal);
    expect(REVIEWER_MAX_OUTPUT_TOKENS).toBe(512);
    expect(model.requests[0]?.maxOutputTokens).toBe(512);
  });
});
