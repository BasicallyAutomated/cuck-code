/**
 * A move to a peer that is not connected says what the instance must be: a paired app's id or name from list_swarm,
 * not an AutoHUB machine from list_machines, and it lists the ones connected now.
 */
import { describe, expect, it } from 'vitest';
import { unpairedInstanceMessage } from './runs-on.ts';

describe('move_session_to_peer refuses an unknown instance by naming what it takes', () => {
  it('says a paired app from list_swarm, not an AutoHUB machine, and lists those connected now', () => {
    const message = unpairedInstanceMessage('my-mac-mini', [{ instanceId: 'i-1', name: 'Studio' }]);
    expect(message).toContain('my-mac-mini is not a paired instance connected now');
    expect(message).toContain('list_swarm');
    expect(message).toContain('lendsEngines');
    expect(message).toContain('not an AutoHUB machine');
    expect(message).toContain('list_machines');
    expect(message).toContain('Connected now: Studio.');
  });

  it('says none are connected when no paired app lends its engines', () => {
    const message = unpairedInstanceMessage('Studio', []);
    expect(message).toContain('Connected now: none.');
  });
});
