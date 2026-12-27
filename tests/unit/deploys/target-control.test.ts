/**
 * A linked deployment's stop and restart on the deploy runner (deploy-runner/src/executor.ts › stopTarget,
 * restartTarget; reached through the hub routes `POST /v1/targets/:id/stop|restart` after the person's approval card in
 * the app): each is journaled with its actor, runs under the target's lock, and is refused while a deploy holds it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { Refusal } from '../../../deploy-runner/src/types.ts';
import { FakeSite, harness, REPO, request, type Harness } from './fakes.ts';

const open: Harness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) {
    h.executor.stop();
    await h.executor.idle();
    h.journal.close();
  }
});

describe('a deployment stopped or restarted from the app', () => {
  it('stops the target’s services, then brings them up again, each journaled with its actor', async () => {
    const site = new FakeSite();
    const h = harness({ site });
    open.push(h);
    site.load('v1');
    site.images.set(`${REPO}:latest`, site.images.get(`${REPO}:v1`) ?? '');
    await site.engine().composeUp({ project: 'x', files: [], cwd: '/', services: [] });
    await h.executor.stopTarget('app', 'hub:You');
    expect(site.composeStops).toBe(1);
    expect(site.serving).toBeNull();
    await h.executor.restartTarget('app', 'hub:You');
    expect(site.serving).toBe('v1');
    expect(
      h.journal
        .recentActions()
        .filter((each) => each.targetId === 'app')
        .map((each) => [each.action, each.actor]),
    ).toEqual(
      expect.arrayContaining([
        ['stop', 'hub:You'],
        ['restart', 'hub:You'],
      ]),
    );
  });

  it('refuses while a deploy holds the target, and an unknown target', async () => {
    const h = harness();
    open.push(h);
    h.site.load('v2');
    const job = h.executor.admit(request('v2'));
    expect(job.status).toBeDefined();
    await expect(h.executor.stopTarget('app', 'hub:You')).rejects.toBeInstanceOf(Refusal);
    await expect(h.executor.stopTarget('nope', 'hub:You')).rejects.toBeInstanceOf(Refusal);
    expect(h.site.composeStops).toBe(0);
  });
});
