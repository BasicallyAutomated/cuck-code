/**
 * A Claude Code subagent on a linked Claude account its parent names (2026-12-07, relaxing "never another
 * account"): `start_subagent`'s `claudeCode.account` names one of the Claude accounts the person already linked, by its
 * name or id (the host resolves it: server/features/accounts/claude-named.ts). Through a REAL crew:
 *
 *  - named and usable: the start answers with that account and its billing, and the spec carries its id (the host runs
 *    the subagent's turns as it, server/features/sessions/crew-on-claude-code.ts)
 *  - unknown, unlinked or not usable by the person: refused with the list of the person's linked Claude accounts,
 *    and nothing starts (never a silent fall back to the project's account)
 *  - a host that offers no way to name one: refused, nothing starts
 *  - none named: the project's account, exactly as before (also ./claude-code-choice.test.ts)
 */
import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '../ports.ts';
import { callTool, fixture, lastResult, say } from './fixture.test-support.ts';
import type { ClaudeSubagents } from './tools.ts';

const model = (asked: string): string | null =>
  ['opus', 'sonnet', 'haiku'].includes(asked) || /^claude-[\w.-]+$/.test(asked) ? asked : null;

/** The person's linked Claude accounts the host would let them use: X (the project's) and Y, an API key K. */
const LINKED = [
  { id: 'acct-x-id', label: 'acct-X', billing: 'subscription' as const },
  { id: 'acct-y-id', label: 'acct-Y', billing: 'subscription' as const },
  { id: 'acct-k-id', label: 'My key', billing: 'api' as const },
];

/** The host's resolver as the server builds it: name or id, any case; else refused with the list. */
const asked: string[] = [];
const claude: ClaudeSubagents = {
  account: 'acct-X',
  billing: 'subscription',
  model,
  accounts: LINKED.map((account) => account.label),
  named: (words) => {
    asked.push(words);
    const wanted = words.trim().toLowerCase();
    const found = LINKED.find(
      (account) => account.id.toLowerCase() === wanted || account.label.toLowerCase() === wanted,
    );
    return Promise.resolve(
      found === undefined
        ? {
            ok: false as const,
            message:
              `claudeCode.account: "${words}" is not a Claude account you linked and may use here; yours: ` +
              LINKED.map((account) => account.label).join(', '),
          }
        : { ok: true as const, id: found.id, label: found.label, billing: found.billing },
    );
  },
};

const BRIEF = 'Goal: notes/a.txt holds the word alpha. Check: cat notes/a.txt prints alpha.';

const startSchemaOf = (request: ModelRequest): Record<string, unknown> | null => {
  const tool = request.tools.find((candidate) => candidate.name === 'start_subagent');
  return (tool?.inputSchema as { readonly properties?: Record<string, unknown> } | undefined)?.properties ?? null;
};

/** Runs the root once per `asks` entry (each a start), and answers what each start returned. */
async function starts(host: ClaudeSubagents, asks: readonly Record<string, unknown>[]) {
  const results: unknown[] = [];
  const requests: ModelRequest[] = [];
  const f = await fixture({
    limit: null,
    claude: host,
    behaviour: (call, request, session) => {
      if (session.title !== 'root') return say('ran');
      requests.push(request);
      if (call > 1) results.push(lastResult(request));
      const ask = asks[call - 1];
      return ask === undefined
        ? say('done')
        : callTool('start_subagent', { role: 'coder', title: 'x', task: BRIEF, ...ask }, `c${String(call)}`);
    },
  });
  await f.runRoot('go');
  return { f, results, requests };
}

describe('a Claude Code subagent on a linked account its parent names', () => {
  it('runs a named, linked account (by name or id, any case): said on the start, its id on the spec', async () => {
    asked.length = 0;
    const { f, results, requests } = await starts(claude, [
      { claudeCode: { model: 'sonnet', effort: 'medium', account: 'ACCT-y' } },
      { claudeCode: { model: 'haiku', effort: 'low', account: 'acct-k-id' } },
    ]);
    // Offered as optional, naming the linked accounts.
    const offered = startSchemaOf(requests[0] as ModelRequest)?.['claudeCode'] as {
      readonly properties: Record<string, unknown>;
      readonly required: readonly string[];
    };
    expect(offered.properties['account']).toBeDefined();
    expect(offered.required).not.toContain('account');
    expect(JSON.stringify(offered)).toContain('acct-Y');

    expect(results[0]).toMatchObject({
      claudeCode: { model: 'sonnet', effort: 'medium', account: 'acct-Y' },
      billing: 'subscription',
    });
    expect(results[1]).toMatchObject({
      claudeCode: { model: 'haiku', effort: 'low', account: 'My key' },
      billing: 'api',
    });
    expect(asked).toEqual(['ACCT-y', 'acct-k-id']);
    const [first, second] = f.crew.snapshot().members;
    expect((await f.sessions.getSession(first?.id ?? ''))?.subagent?.claudeCode).toEqual({
      model: 'sonnet',
      effort: 'medium',
      accountId: 'acct-y-id',
    });
    expect((await f.sessions.getSession(second?.id ?? ''))?.subagent?.claudeCode).toMatchObject({
      accountId: 'acct-k-id',
    });
  });

  it('refuses an unknown or unusable account with the list of linked accounts, and starts nothing', async () => {
    const { f, results } = await starts(claude, [
      { claudeCode: { model: 'sonnet', effort: 'medium', account: 'someone-elses' } },
      { claudeCode: { model: 'sonnet', effort: 'medium', account: '' } },
    ]);
    const refusal = JSON.stringify(results[0]);
    expect(refusal).toContain('someone-elses');
    expect(refusal).toContain('acct-X, acct-Y, My key');
    expect(JSON.stringify(results[1])).toContain('claudeCode.account');
    expect(f.crew.snapshot().members).toHaveLength(0);
  });

  it('refuses a named account where the host offers no way to name one', async () => {
    const plain: ClaudeSubagents = { account: 'acct-X', model };
    const { f, results, requests } = await starts(plain, [
      { claudeCode: { model: 'sonnet', effort: 'medium', account: 'acct-Y' } },
    ]);
    expect(JSON.stringify(results[0])).toContain('claudeCode.account');
    expect(f.crew.snapshot().members).toHaveLength(0);
    const offered = startSchemaOf(requests[0] as ModelRequest)?.['claudeCode'] as {
      readonly properties: Record<string, unknown>;
    };
    expect(offered.properties['account']).toBeUndefined();
  });

  it('with no account named runs on the project account, its spec naming none', async () => {
    asked.length = 0;
    const { f, results } = await starts(claude, [{ claudeCode: { model: 'sonnet', effort: 'low' } }]);
    expect(results[0]).toMatchObject({ claudeCode: { model: 'sonnet', effort: 'low', account: 'acct-X' } });
    expect(asked).toEqual([]);
    const [member] = f.crew.snapshot().members;
    expect((await f.sessions.getSession(member?.id ?? ''))?.subagent?.claudeCode).toEqual({
      model: 'sonnet',
      effort: 'low',
    });
  });
});
