import { describe, expect, it, vi } from 'vitest';
import { commands, type CommandInvocation } from '@cuckcode/ui/commands';
import { offeredCommands, runChatCommand, type ChatCommandHandlers } from './commands.ts';

/** `text` as the composer reads it (AgentComposer's composerCommand): `/alias rest`. */
const invoke = (text: string, handlers: ChatCommandHandlers): boolean | string => {
  const alias = text.slice(1).split(/\s+/u)[0] ?? '';
  const definition = commands.resolve(alias);
  if (definition === undefined) throw new Error(`${text} is no command`);
  const invocation: CommandInvocation = {
    id: definition.id,
    alias,
    text: text.slice(1 + alias.length).replace(/^\s+/u, ''),
    surface: 'composer',
  };
  return runChatCommand(invocation, handlers);
};

describe('the one command table', () => {
  it('runs a command the chat offers, by either naming style, with its text', () => {
    const stop = vi.fn();
    const mode = vi.fn(() => true);
    const compact = vi.fn(() => true);
    const handlers = { stop, mode, compact };
    expect(invoke('/stop', handlers)).toBe(true);
    expect(invoke('/safeword', handlers)).toBe(true);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(invoke('/mode plan', handlers)).toBe(true);
    expect(mode).toHaveBeenCalledWith('plan');
    expect(invoke('/compact   the tests  ', handlers)).toBe(true);
    expect(compact).toHaveBeenCalledWith('the tests');
  });

  it('a command the chat does not offer, or declines, goes as a message', () => {
    const loop = vi.fn(() => false);
    expect(invoke('/plan a minimap', { stop: vi.fn() })).toBe(false);
    expect(invoke('/loop 3 times: go', { loop })).toBe(false);
    expect(loop).toHaveBeenCalledWith('3 times: go');
    expect(invoke('/stop', {})).toBe(false);
  });

  it('/plan and /plan-done reach the plan handler with their invocation; /init its own', () => {
    const plan = vi.fn((_invocation: CommandInvocation) => true);
    const init = vi.fn(() => true);
    expect(invoke('/plan a minimap', { plan, init })).toBe(true);
    expect(invoke('/plan-done', { plan, init })).toBe(true);
    expect(plan.mock.calls.map(([invocation]) => invocation.id)).toEqual(['plan.start', 'plan.close']);
    expect(invoke('/init', { plan, init })).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('/prompt is a command of the composer (decision D3): its handler gives the field its new words', () => {
    const prompt = vi.fn((words: string) => `the ${words} prompt`);
    expect(invoke('/prompt standup', { prompt })).toBe('the standup prompt');
    expect(prompt).toHaveBeenCalledWith('standup');
  });

  it('what a chat offers is what it has handlers for', () => {
    expect([...offeredCommands({ stop: vi.fn(), compact: vi.fn(() => true) })].sort()).toEqual(['compact', 'stop']);
  });
});
