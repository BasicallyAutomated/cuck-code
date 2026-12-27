/**
 * The chat harnesses' rules (src/app/code/harness/harnesses.ts): the one list every menu reads, the harness
 * a chat runs on now and after the running reply, what Convert harness offers, and the request a pick sends.
 *
 * Negative controls: each rule is also run against the naive reading it replaces (every listed harness pickable; the
 * harness read from the Claude switch alone; one request shape for all), and that reading is shown to break it.
 */
import { describe, expect, it } from 'vitest';
import type { ChatHarness, ChatHarnessId, CodeSessionRunsOn } from '../../../../src/api/contract/index.ts';
import {
  carriesConversation,
  carriesOf,
  chatHarnessOf,
  convertTargets,
  firstAvailable,
  pendingHarnessOf,
  placeholderHarness,
  runsOnRequestFor,
  type ConvertTarget,
} from '../../../../src/app/code/harness/harnesses.ts';
import { SAMPLE_CHAT_HARNESSES, EMPTY_CHAT_HARNESSES } from '../../../../src/mocks/chat-harnesses.mock.ts';

const LIST = SAMPLE_CHAT_HARNESSES.harnesses;
const stateOf = (targets: readonly ConvertTarget[], id: ChatHarnessId) =>
  targets.find((target) => target.harness.id === id)?.state;

const runsOn = (patch: Partial<CodeSessionRunsOn>): CodeSessionRunsOn => ({
  sessionId: 's',
  engine: { kind: 'agent' },
  peer: null,
  choices: [],
  machine: null,
  machineChoices: [],
  claudeCode: null,
  carryConversation: true,
  ...patch,
});

/** The reading before the list: every harness offered unless it is the current one. */
const naiveTargets = (list: readonly ChatHarness[], current: ChatHarnessId): readonly ConvertTarget[] =>
  list.map((harness) => ({ harness, state: harness.id === current ? 'current' : 'available', refusal: null }));

describe('the chat harnesses', () => {
  it('lists every harness in the contract’s order, the current one as such', () => {
    const targets = convertTargets(LIST, 'cuck-code', true);
    expect(targets.map((target) => target.harness.id)).toEqual(['cuck-code', 'claude-code', 'opencode', 'codex']);
    expect(stateOf(targets, 'cuck-code')).toBe('current');
    expect(stateOf(targets, 'claude-code')).toBe('available');
    expect(stateOf(targets, 'opencode')).toBe('available');
    expect(stateOf(targets, 'codex')).toBe('available');
  });

  it('refuses one that cannot answer here, in the server’s own words', () => {
    const targets = convertTargets(EMPTY_CHAT_HARNESSES.harnesses, 'cuck-code', true);
    const codex = targets.find((target) => target.harness.id === 'codex');
    expect(codex?.state).toBe('refused');
    expect(codex?.refusal).toEqual({
      kind: 'unavailable',
      detail: 'Codex isn’t installed on this machine (the `codex` command was not found).',
    });
    // Negative control: the naive reading offers Codex as if it could answer.
    expect(stateOf(naiveTargets(EMPTY_CHAT_HARNESSES.harnesses, 'cuck-code'), 'codex')).toBe('available');
  });

  it('refuses OpenCode without an account, saying what to add', () => {
    const targets = convertTargets(EMPTY_CHAT_HARNESSES.harnesses, 'cuck-code', true);
    const opencode = targets.find((target) => target.harness.id === 'opencode');
    expect(opencode?.state).toBe('refused');
    expect(opencode?.refusal).toEqual({
      kind: 'unavailable',
      detail: 'OpenCode needs an API-key account; add one in Settings › My AI accounts.',
    });
    expect(firstAvailable(targets)).toBeNull();
    expect(firstAvailable(naiveTargets(EMPTY_CHAT_HARNESSES.harnesses, 'cuck-code'))).not.toBeNull();
  });

  it('a chat on another computer or machine converts from the Session tab, never here', () => {
    const targets = convertTargets(LIST, 'cuck-code', false);
    expect(targets.filter((target) => target.state === 'available')).toEqual([]);
    expect(targets.find((target) => target.harness.id === 'opencode')?.refusal).toEqual({ kind: 'elsewhere' });
  });

  it('reads the chat’s harness from what answers its turns', () => {
    const account = { id: 'a', label: 'A' };
    expect(chatHarnessOf(runsOn({ engine: { kind: 'harness', harness: 'opencode', account, models: [] } }))).toBe(
      'opencode',
    );
    expect(chatHarnessOf(runsOn({ engine: { kind: 'claude-code', account } }))).toBe('claude-code');
    // The engine wins over a stale field; a Claude Code chat on the API while its account is out stays one.
    expect(chatHarnessOf(runsOn({ harness: 'cuck-code', engine: { kind: 'claude-code', account } }))).toBe(
      'claude-code',
    );
    const until = '2026-11-29T20:00:00.000Z';
    expect(
      chatHarnessOf(runsOn({ harness: 'claude-code', engine: { kind: 'agent', ranOut: { account, until } } })),
    ).toBe('claude-code');
    expect(chatHarnessOf(runsOn({ harness: 'claude-code', engine: { kind: 'agent' } }))).toBe('cuck-code');
    expect(chatHarnessOf(runsOn({ engine: { kind: 'refused', reason: 'revoked' } }))).toBe('claude-code');
    expect(chatHarnessOf(runsOn({ engine: { kind: 'refused', reason: 'x', harness: 'opencode' } }))).toBe('opencode');
    expect(chatHarnessOf(runsOn({}))).toBe('cuck-code');
    // Negative control: reading only "is it Claude Code" calls an OpenCode chat this app's agent.
    const naive = (data: CodeSessionRunsOn): ChatHarnessId =>
      data.engine.kind === 'claude-code' ? 'claude-code' : 'cuck-code';
    expect(
      naive(runsOn({ harness: 'opencode', engine: { kind: 'harness', harness: 'opencode', account, models: [] } })),
    ).not.toBe('opencode');
  });

  it('a pick made while a reply runs names the harness that takes over', () => {
    expect(pendingHarnessOf(runsOn({}))).toBeNull();
    expect(pendingHarnessOf(runsOn({ pending: { harness: 'opencode', claudeCode: false } }))).toBe('opencode');
    expect(pendingHarnessOf(runsOn({ pending: { claudeCode: true } }))).toBe('claude-code');
    expect(pendingHarnessOf(runsOn({ pending: { carryConversation: false } }))).toBeNull();
  });

  it('sends the built-in two through the Claude Code switch, another by its id', () => {
    expect(runsOnRequestFor('cuck-code')).toEqual({ peer: null, claudeCode: false });
    expect(runsOnRequestFor('claude-code')).toEqual({ peer: null, claudeCode: true });
    expect(runsOnRequestFor('opencode')).toEqual({ peer: null, harness: 'opencode' });
  });

  it('says what comes along, and carries the conversation only where it is taken and the switch is on', () => {
    const opencode = LIST.find((harness) => harness.id === 'opencode');
    if (opencode === undefined) throw new Error('the sample list has OpenCode');
    expect(carriesOf(opencode)).toEqual(['conversation', 'memory', 'files', 'resume']);
    expect(carriesConversation(opencode, true)).toBe(true);
    expect(carriesConversation(opencode, false)).toBe(false);
    const bare = placeholderHarness('codex', 'Codex');
    expect(carriesOf(bare)).toEqual([]);
    expect(carriesConversation(bare, true)).toBe(false);
  });
});
