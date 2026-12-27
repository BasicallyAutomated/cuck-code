/**
 * A server-hosted session's approval cards asked in the terminal (terminal mode, ../src/tui/server-cards.ts): which
 * card waits, whether it still does, and the question it becomes. The end-to-end proof (the real CLI on a real TTY,
 * resumed on the app's own session) is server/features/sessions/verify-session-terminal-cuck.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { MessagePart, PermissionRequestPart } from '../../sdk/src/index.ts';
import { requestOfCard, stillWaiting, waitingCard } from '../src/tui/server-cards.ts';

const card = (over: Partial<PermissionRequestPart> = {}): PermissionRequestPart => ({
  type: 'permission_request',
  id: 'p1',
  action: 'execute',
  tool: 'cmd.run',
  target: 'pnpm test',
  cwd: '/work',
  sessionRule: 'pnpm test:*',
  options: ['allow_once', 'allow_session', 'deny'],
  status: 'pending',
  decision: null,
  ...over,
});

describe('server cards in the terminal', () => {
  it('finds the first card that waits and was not asked yet', () => {
    const parts: (MessagePart | undefined)[] = [
      { type: 'text', text: 'hi' },
      card({ id: 'done', status: 'allowed', decision: 'allow_once' }),
      card({ id: 'p1' }),
      card({ id: 'p2' }),
    ];
    expect(waitingCard(parts, new Set())?.id).toBe('p1');
    expect(waitingCard(parts, new Set(['p1']))?.id).toBe('p2');
    expect(waitingCard(parts, new Set(['p1', 'p2']))).toBeNull();
  });

  it('knows when a card stops waiting (answered elsewhere, or its turn ended)', () => {
    expect(stillWaiting([card()], 'p1')).toBe(true);
    expect(stillWaiting([card({ status: 'expired' })], 'p1')).toBe(false);
    expect(stillWaiting([], 'p1')).toBe(false);
  });

  it('asks a card as the local host asks: its target, folder, rule and answers', () => {
    expect(requestOfCard(card())).toEqual({
      requestId: 'p1',
      callId: 'p1',
      tool: 'cmd.run',
      category: 'execute',
      target: 'pnpm test',
      cwd: '/work',
      sessionRule: 'pnpm test:*',
      options: ['allow_once', 'allow_session', 'deny'],
    });
    // A server tool the terminal does not know by name is asked about by its kind.
    expect(requestOfCard(card({ tool: 'mcp.wipe_worktree', action: 'edit', cwd: null })).tool).toBe('fs.write');
    expect(requestOfCard(card({ tool: 'mcp.wipe_worktree', action: 'edit', cwd: null }))).not.toHaveProperty('cwd');
  });
});
