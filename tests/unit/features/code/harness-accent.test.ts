/**
 * The composer's outline says which harness a chat runs on (2026-12-20): the colour follows what ANSWERS the chat's turns.
 */
import { describe, expect, it } from 'vitest';
import type { CodeSessionEngine } from '../../../../src/api/contract/index.ts';
import { harnessAccent } from '../../../../src/app/code/harness/harnesses.ts';

const account = { id: 'a1', label: 'Precision' };

describe('harnessAccent', () => {
  it('orange for Claude Code, green for Codex, blue for OpenCode, none for Cuck Code', () => {
    const claude: CodeSessionEngine = { kind: 'claude-code', account };
    const codex: CodeSessionEngine = { kind: 'harness', harness: 'codex', account, models: [] };
    const opencode: CodeSessionEngine = { kind: 'harness', harness: 'opencode', account, models: [] };
    expect(harnessAccent(claude)).toBe('ember');
    expect(harnessAccent(codex)).toBe('moss');
    expect(harnessAccent(opencode)).toBe('sky');
    expect(harnessAccent({ kind: 'agent' })).toBeUndefined();
  });

  it('a Claude Code chat answered by this app’s agent while its account is out stays a Claude Code chat (orange)', () => {
    const ranOut: CodeSessionEngine = { kind: 'agent', ranOut: { account, until: '2026-12-21T00:00:00.000Z' } };
    expect(harnessAccent(ranOut)).toBe('ember');
  });

  it('a refused harness still shows the harness that was picked', () => {
    expect(harnessAccent({ kind: 'refused', reason: 'not signed in', harness: 'codex' })).toBe('moss');
  });

  it('no answer yet (the page still loading): no colour, never a guess', () => {
    expect(harnessAccent(undefined)).toBeUndefined();
  });
});
