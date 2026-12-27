/**
 * Parent by request on a Claude Code run (./claude-parent.ts): the pointer and the request line come only with the
 * worker tools lent, and the request line only for a person's plain request for a worker; the parent's model as a
 * catalogue id, priced by the crew's parent-alone estimate.
 */
import { describe, expect, it } from 'vitest';
import { PARENT_BY_REQUEST_SKILL } from '@cuckcode/agent-runtime/subagents';
import {
  CLAUDE_PARENT_POINTER,
  claudeParentModelId,
  claudeParentPrompt,
  parentRequestFor,
  withParentRequest,
} from './claude-parent.ts';

const LENT = ['start_subagent', 'wait_for_subagent', 'message_subagent', 'use_skill'];

describe('the pointer and the request line', () => {
  it('a plain request with the worker tools lent: the pointer, and a line to load the procedure', () => {
    expect(claudeParentPrompt(LENT)).toBe(CLAUDE_PARENT_POINTER);
    // One text: the skill's own description, never a second copy of the procedure.
    expect(CLAUDE_PARENT_POINTER).toContain(PARENT_BY_REQUEST_SKILL.description);
    expect(CLAUDE_PARENT_POINTER).toContain('not your own Skill tool');
    const message = withParentRequest(
      'Have qwen 3.8 fix the date test',
      parentRequestFor('Have qwen 3.8 fix the date test', LENT),
    );
    expect(message).toContain('direct a worker: qwen 3.8');
    expect(message).toContain('use_skill tool, arguments "qwen 3.8"');
  });

  it('`/parent-by-request qwen 3.8`: the request line too, and no slash command reaches Claude Code', () => {
    const message = withParentRequest(
      '/parent-by-request qwen 3.8',
      parentRequestFor('/parent-by-request qwen 3.8', LENT),
    );
    expect(message).toContain('use_skill tool, arguments "qwen 3.8"');
    expect(message.trimStart().startsWith('/')).toBe(false);
    const unnamed = withParentRequest('/parent-by-request', parentRequestFor('/parent-by-request', LENT));
    expect(unnamed).toContain('arguments "a cheaper model"');
    // Another slash command is left alone (Claude Code's own, or a library skill's).
    expect(parentRequestFor('/review the diff', LENT)).toBeNull();
  });

  it('an ordinary request: the pointer only, the message unchanged', () => {
    expect(claudeParentPrompt(LENT)).not.toBeNull();
    const request = parentRequestFor('what is qwen 3.8 good at?', LENT);
    expect(request).toBeNull();
    expect(withParentRequest('what is qwen 3.8 good at?', request)).toBe('what is qwen 3.8 good at?');
  });

  it('the control: without the worker tools lent, nothing at all', () => {
    const lent = ['start_subagent', 'wait_for_subagent'];
    expect(claudeParentPrompt(lent)).toBeNull();
    expect(parentRequestFor('Have qwen 3.8 fix the date test', lent)).toBeNull();
  });
});

describe('claudeParentModelId', () => {
  it('maps what Claude Code says it runs on, an id or an alias, to the catalogue id', () => {
    expect(claudeParentModelId('claude-opus-5-5')).toBe('anthropic/claude-opus-5-5');
    expect(claudeParentModelId('claude-sonnet-5-5[1m]')).toBe('anthropic/claude-sonnet-5-5');
    expect(claudeParentModelId('opus')).toMatch(/^anthropic\/claude-opus-/);
  });

  it('is null for nothing said, or a name this app does not price', () => {
    expect(claudeParentModelId(null)).toBeNull();
    expect(claudeParentModelId('claude-stand-in')).toBeNull();
    expect(claudeParentModelId('gpt-5-mini')).toBeNull();
  });
});
