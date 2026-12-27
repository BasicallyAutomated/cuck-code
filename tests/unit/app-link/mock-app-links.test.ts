/**
 * Accounts phase 4b, the mock backend's AutoHUB links (src/api/worker/mock/app-link.ts) as the engine keeps them: one
 * list, the primary first, that every link route reads and changes. Pairing adds a hub (a further one with a fresh id,
 * named by its address); the same hub twice is refused before the code is looked at; each link is switched and
 * unlinked by its id (404 for one that is not there, the other untouched); the single-link routes answer for the
 * primary and refuse a change while two are paired; unlinking the primary makes the next one primary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import {
  APP_LINK_MANY_ERROR,
  APP_LINK_SAME_HUB_ERROR,
  CONNECTED_APP_LINK,
  MOCK_APP_LINK_CODE,
} from '../../../src/mocks/app-link.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

function api(scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  return handle.client;
}

const PRIMARY_URL = CONNECTED_APP_LINK.hub?.url ?? '';
const OTHER_URL = 'https://hub-b.example.org/api/plugins/acme';
const ids = async (client: ApiClientHandle['client']) => (await client.listAppLinks()).links.map((link) => link.linkId);

describe('the mock’s AutoHUB links', () => {
  it('pairing another hub adds a link with a fresh id, named by its address; the same hub twice is refused', async () => {
    const client = api();
    const before = await ids(client);
    const added = await client.pairAppLink({ hubUrl: `${OTHER_URL}/`, code: MOCK_APP_LINK_CODE });
    expect(added.linkId).not.toBeNull();
    expect(before).not.toContain(added.linkId);
    expect(added.hub).toMatchObject({ url: OTHER_URL, name: 'hub-b.example.org' });
    expect(await ids(client)).toEqual([...before, added.linkId]);
    // The same hub again (as typed, or as the dataset's), even with the right code: 409, nothing added.
    for (const hubUrl of [OTHER_URL, ` ${PRIMARY_URL}/ `]) {
      await expect(client.pairAppLink({ hubUrl, code: MOCK_APP_LINK_CODE })).rejects.toMatchObject({
        body: { code: 'conflict', requestId: APP_LINK_SAME_HUB_ERROR.error.requestId },
      });
    }
    // A wrong code for a new hub is the other refusal.
    await expect(client.pairAppLink({ hubUrl: 'https://hub-c.example.org', code: 'WRONG-0000' })).rejects.toMatchObject(
      { body: { code: 'conflict', message: 'That code is unknown, used or expired.' } },
    );
    expect(await ids(client)).toEqual([...before, added.linkId]);
  });

  it('each link is switched and unlinked by its id; the single-link routes refuse a change while two are paired', async () => {
    const client = api();
    // Whatever the dataset pairs (the primary first), and one more.
    const before = (await client.listAppLinks()).links;
    const other = await client.pairAppLink({ hubUrl: OTHER_URL, code: MOCK_APP_LINK_CODE });
    const otherId = other.linkId ?? '';
    const all = [...before.map((link) => link.linkId), otherId];
    expect(all[0]).toBe(CONNECTED_APP_LINK.linkId);
    await expect(client.unlinkApp()).rejects.toMatchObject({ body: APP_LINK_MANY_ERROR.error });
    await expect(client.setAppLinkHostedUi({ enabled: false })).rejects.toMatchObject({
      body: APP_LINK_MANY_ERROR.error,
    });
    expect((await client.getAppLink()).linkId).toBe(all[0]);

    const switched = await client.setAppLinkHostedUiById(otherId, { enabled: false });
    expect(switched).toMatchObject({ linkId: otherId, hostedUi: false });
    expect((await client.listAppLinks()).links.map((link) => [link.linkId, link.hostedUi])).toEqual([
      ...before.map((link) => [link.linkId, link.hostedUi]),
      [otherId, false],
    ]);

    for (const call of [
      () => client.unlinkAppLinkById('no-such-link'),
      () => client.setAppLinkHostedUiById('no-such-link', { enabled: true }),
    ]) {
      await expect(call()).rejects.toMatchObject({ body: { code: 'not_found' } });
    }
    expect(await ids(client)).toEqual(all);

    // Unlinking the primary by its id: the others stay and the next is the primary now.
    expect((await client.unlinkAppLinkById(all[0] ?? '')).state).toBe('unlinked');
    expect(await ids(client)).toEqual(all.slice(1));
    expect((await client.getAppLink()).linkId).toBe(all[1]);
    // Down to one (each by its id), the single-link routes work again.
    for (const linkId of all.slice(1, -1)) await client.unlinkAppLinkById(linkId ?? '');
    expect(await ids(client)).toEqual([otherId]);
    expect((await client.getAppLink()).linkId).toBe(otherId);
    expect((await client.unlinkApp()).state).toBe('unlinked');
    expect(await ids(client)).toEqual([]);
  });

  it('starts with none paired when the list (or the single link) is asked for its empty variant; the first is the dataset’s hub', async () => {
    for (const endpoint of ['listAppLinks', 'getAppLink'] as const) {
      const client = api({ global: null, endpoints: { [endpoint]: { variant: 'empty' } } });
      expect(await ids(client), endpoint).toEqual([]);
      expect((await client.getAppLink()).state, endpoint).toBe('unlinked');
      const first = await client.pairAppLink({ hubUrl: 'https://hub.example.com', code: MOCK_APP_LINK_CODE });
      expect(first, endpoint).toMatchObject({
        linkId: CONNECTED_APP_LINK.linkId,
        state: 'connected',
        hub: { name: CONNECTED_APP_LINK.hub?.name, url: 'https://hub.example.com' },
      });
      expect(await ids(client), endpoint).toEqual([CONNECTED_APP_LINK.linkId]);
    }
  });

  it('hiding a project changes every link’s visible count (hiding is the app’s)', async () => {
    const client = api();
    await client.pairAppLink({ hubUrl: OTHER_URL, code: MOCK_APP_LINK_CODE });
    const projects = await client.listAppLinkProjects();
    const shown = projects.projects.filter((project) => project.visible);
    const first = shown[0];
    if (first === undefined) throw new Error('no visible project in the dataset');
    await client.setAppLinkProject(first.projectId, { visible: false });
    const counts = (await client.listAppLinks()).links.map((link) => link.visibleProjects);
    expect(counts.length).toBeGreaterThanOrEqual(2);
    expect(counts.every((count) => count === shown.length - 1)).toBe(true);
  });
});
