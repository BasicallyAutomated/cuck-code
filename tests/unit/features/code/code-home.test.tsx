/**
 * The Code tab's home (src/api/contract/code-home.ts; src/features/code/views/project-groups), against the in-process
 * MockBackend:
 *  - the schemas are the contract's types, and the client's pin list is TOLERANT: a pin of an unknown kind, or one it
 *    cannot read, is skipped and the rest still show (the negative control: the server's strict list refuses the same
 *    answer whole, which is what "Pinned sessions could not load" was);
 *  - the pins fall back to the older pinned-sessions list on a server without `listCodePins`, and only then;
 *  - the layout (top level, a folder's projects, a move before the server answers);
 *  - the projects home: cards, a folder made, a project moved into it with Move to folder… (the keyboard and phone
 *    way) and out again, a folder opened, and a deleted folder giving its projects back;
 *  - the Pinned section: a project and a folder pinned from their menus, each opening its target.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type * as z from 'zod';
import type {
  CodePinList,
  CodePinState,
  CodeProjectActivityList,
  CodeProjectGroup,
  CodeProjectGroupList,
  CreateCodeProjectGroupRequest,
  PlaceCodeProjectRequest,
  SetCodePinRequest,
  UpdateCodeProjectGroupRequest,
} from '../../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../../src/api/client.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type {
  codePinListSchema,
  codePinStateSchema,
  codeProjectActivityListSchema,
  codeProjectGroupListSchema,
  codeProjectGroupSchema,
  createCodeProjectGroupRequestSchema,
  placeCodeProjectRequestSchema,
  setCodePinRequestSchema,
  updateCodeProjectGroupRequestSchema,
} from '../../../../src/api/worker/http/code-home.ts';
import {
  codePinListSchema as tolerantPins,
  codePinListStrictSchema as strictPins,
} from '../../../../src/api/worker/http/code-home.ts';
import { t } from '../../../../src/copy/index.ts';
import { CODE_GROUP_PARAM, CODE_PROJECT_PARAM } from '../../../../src/features/code/params.ts';
import { layoutOf, withPlacement } from '../../../../src/features/code/views/project-groups/layout.ts';
import { pinsQuery } from '../../../../src/features/code/views/project-groups/queries.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { SAMPLE_PROJECT, SAMPLE_SESSION } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createTestServices, renderRoutes } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function mockApi(): ApiClientHandle {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
}

const NOW = '2026-11-29T10:00:00.000Z';
const group = (id: string, name: string, projectIds: readonly string[] = []): CodeProjectGroup => ({
  id,
  name,
  projectIds,
  pinnedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
});

describe('the code home schemas', () => {
  it('infer the contract types', () => {
    expectTypeOf<z.infer<typeof codeProjectGroupSchema>>().toEqualTypeOf<CodeProjectGroup>();
    expectTypeOf<z.infer<typeof codeProjectGroupListSchema>>().toEqualTypeOf<CodeProjectGroupList>();
    expectTypeOf<z.infer<typeof createCodeProjectGroupRequestSchema>>().toEqualTypeOf<CreateCodeProjectGroupRequest>();
    expectTypeOf<z.infer<typeof updateCodeProjectGroupRequestSchema>>().toEqualTypeOf<UpdateCodeProjectGroupRequest>();
    expectTypeOf<z.infer<typeof placeCodeProjectRequestSchema>>().toEqualTypeOf<PlaceCodeProjectRequest>();
    expectTypeOf<z.infer<typeof codeProjectActivityListSchema>>().toEqualTypeOf<CodeProjectActivityList>();
    expectTypeOf<z.output<typeof codePinListSchema>>().toEqualTypeOf<CodePinList>();
    expectTypeOf<z.infer<typeof setCodePinRequestSchema>>().toEqualTypeOf<SetCodePinRequest>();
    expectTypeOf<z.infer<typeof codePinStateSchema>>().toEqualTypeOf<CodePinState>();
  });

  const answer = {
    pins: [
      { kind: 'group', pinnedAt: NOW, group: group('g-1', 'Client work') },
      // A newer server's kind this build has never heard of.
      { kind: 'workflow', pinnedAt: NOW, workflow: { id: 'w-1' } },
      { kind: 'project', pinnedAt: NOW, project: SAMPLE_PROJECT },
      // A known kind it cannot read (no project).
      { kind: 'project', pinnedAt: NOW },
      'not even a pin',
      { kind: 'session', pinnedAt: NOW, session: { ...SAMPLE_SESSION, pinnedAt: NOW }, projectName: 'tiny-math' },
    ],
  };

  it('keeps every pin it can read and skips the rest, so one stale pin never fails the list', () => {
    const parsed = tolerantPins.safeParse(answer);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.pins.map((pin) => pin.kind)).toEqual(['group', 'project', 'session']);
  });

  it('negative control: the strict list (the server’s own check) refuses the same answer whole', () => {
    expect(strictPins.safeParse(answer).success).toBe(false);
    // ...and takes it once only pins of known kinds are left.
    const known = { pins: answer.pins.filter((_, index) => [0, 2, 5].includes(index)) };
    expect(strictPins.safeParse(known).success).toBe(true);
  });
});

describe('the pins query', () => {
  it('reads every pin, and falls back to the older pinned-sessions list only on a server without it', async () => {
    const handle = mockApi();
    const api = handle.client;
    const session = await api.startCodeSession(SAMPLE_PROJECT.id, { toolHost: 'server', title: 'Pinned work' });
    await api.updateCodeSession(session.id, { pinned: true });
    const { queryFn } = pinsQuery(api);
    if (typeof queryFn !== 'function') throw new Error('the pins query has no function');
    const read = () => queryFn({ signal: new AbortController().signal } as never);
    expect((await read()).pins.map((pin) => pin.kind)).toEqual(['session']);

    const older = vi.spyOn(api, 'listPinnedCodeSessions');
    const missing = new ApiRequestError({ code: 'not_found', message: 'Not found', retryable: false, requestId: 'r' });
    vi.spyOn(api, 'listCodePins').mockRejectedValueOnce(missing);
    const fallen = await read();
    expect(older).toHaveBeenCalledTimes(1);
    expect(fallen.pins.map((pin) => (pin.kind === 'session' ? pin.session.id : pin.kind))).toEqual([session.id]);
    // Any other failure is the list's own error, never a silent fallback.
    const down = new ApiRequestError({ code: 'unavailable', message: 'Down', retryable: true, requestId: 'r' });
    vi.spyOn(api, 'listCodePins').mockRejectedValueOnce(down);
    await expect(read()).rejects.toBe(down);
    expect(older).toHaveBeenCalledTimes(1);
  });
});

describe('the projects layout', () => {
  const a = { ...SAMPLE_PROJECT, id: 'p-a', name: 'A' };
  const b = { ...SAMPLE_PROJECT, id: 'p-b', name: 'B' };
  const c = { ...SAMPLE_PROJECT, id: 'p-c', name: 'C' };

  it('puts each project at the top level or in its one folder, in the list’s order', () => {
    const layout = layoutOf([a, b, c], [group('g-1', 'One', ['p-c', 'p-a', 'p-gone'])]);
    expect(layout.topLevel.map((p) => p.id)).toEqual(['p-b']);
    expect(layout.inFolder('g-1').map((p) => p.id)).toEqual(['p-a', 'p-c']);
    expect(layout.folderOf.get('p-a')).toBe('g-1');
  });

  it('moves a project into a folder out of any other, and back to the top level', () => {
    const groups = [group('g-1', 'One', ['p-a']), group('g-2', 'Two')];
    const moved = withPlacement(groups, 'p-a', 'g-2');
    expect(moved.map((g) => g.projectIds)).toEqual([[], ['p-a']]);
    expect(withPlacement(moved, 'p-a', null).map((g) => g.projectIds)).toEqual([[], []]);
    // An unchanged folder keeps its identity (nothing re-renders for it).
    expect(withPlacement(groups, 'p-b', 'g-1')[1]).toBe(groups[1]);
  });
});

function renderHome(handle: ApiClientHandle, at = '/code') {
  return renderRoutes([{ path: '/code', element: <ProjectList /> }], {
    services: createTestServices({ api: handle.client, apiHandle: handle }),
    initialEntries: [at],
  });
}

const grid = () => screen.findByRole('list', { name: t('code.projects.gridLabel') });
const cardNames = async (): Promise<readonly string[]> =>
  within(await grid())
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);

describe('the projects home', () => {
  it('draws folders and projects as cards, and moves a project in and out with Move to folder…', async () => {
    const handle = mockApi();
    const api = handle.client;
    const website = await api.createCodeProject({ name: 'Website', source: { kind: 'empty' } });
    const { router } = renderHome(handle);
    await waitFor(async () => {
      expect(await cardNames()).toEqual(['Experiments', 'Website', SAMPLE_PROJECT.name]);
    });

    // A new folder, from the projects' heading.
    fireEvent.click(screen.getByRole('button', { name: t('code.folders.new') }));
    const create = await screen.findByRole('dialog', { name: t('code.folders.create.title') });
    fireEvent.change(within(create).getByRole('textbox', { name: t('code.folders.name') }), {
      target: { value: 'Client work' },
    });
    fireEvent.click(within(create).getByRole('button', { name: t('code.folders.create.submit') }));
    await waitFor(async () => {
      expect(await cardNames()).toEqual(['Client work', 'Experiments', 'Website', SAMPLE_PROJECT.name]);
    });

    // Move to folder… (the keyboard, touch and phone way): Website into Client work.
    fireEvent.click(screen.getByRole('button', { name: t('code.deleteProject.rowActions', { name: 'Website' }) }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.projects.moveToFolder') }));
    const move = await screen.findByRole('dialog', { name: t('code.folders.move.title', { name: 'Website' }) });
    fireEvent.click(within(move).getByRole('radio', { name: 'Client work' }));
    fireEvent.click(within(move).getByRole('button', { name: t('code.folders.move.submit') }));
    await waitFor(async () => {
      expect(await cardNames()).toEqual(['Client work', 'Experiments', SAMPLE_PROJECT.name]);
    });
    const folders = (await api.listCodeProjectGroups()).groups;
    const client = folders.find((one) => one.name === 'Client work');
    expect(client?.projectIds).toEqual([website.id]);

    // Open the folder: its projects, and the way back out.
    fireEvent.click(screen.getByRole('button', { name: t('code.folders.open', { name: 'Client work' }) }));
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_GROUP_PARAM)).toBe(client?.id);
    });
    const inside = await screen.findByRole('list', { name: 'Client work' });
    expect(
      within(inside)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([t('code.folders.outTitle'), 'Website']);

    // Out again, to the top level.
    fireEvent.click(screen.getByRole('button', { name: t('code.deleteProject.rowActions', { name: 'Website' }) }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.projects.moveToFolder') }));
    const back = await screen.findByRole('dialog', { name: t('code.folders.move.title', { name: 'Website' }) });
    fireEvent.click(within(back).getByRole('radio', { name: t('code.folders.move.none') }));
    fireEvent.click(within(back).getByRole('button', { name: t('code.folders.move.submit') }));
    expect(await screen.findByText(t('code.folders.inside.emptyTitle'))).toBeTruthy();
    expect((await api.listCodeProjectGroups()).groups.flatMap((one) => one.projectIds)).toEqual([]);
  });

  it('deletes a folder and gives its projects back to the top level, deleting none', async () => {
    const handle = mockApi();
    const api = handle.client;
    await api.createCodeProjectGroup({ name: 'Holder', projectIds: [SAMPLE_PROJECT.id] });
    renderHome(handle);
    await waitFor(async () => {
      expect(await cardNames()).toEqual(['Experiments', 'Holder']);
    });
    fireEvent.click(screen.getByRole('button', { name: t('code.folders.actions', { name: 'Holder' }) }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.folders.delete') }));
    const confirm = await screen.findByRole('alertdialog', {
      name: t('code.folders.deleteDialog.title', { name: 'Holder' }),
    });
    expect(confirm.textContent).toContain(t('code.folders.deleteDialog.description'));
    fireEvent.click(within(confirm).getByRole('button', { name: t('code.folders.deleteDialog.confirm') }));
    await waitFor(async () => {
      expect(await cardNames()).toEqual(['Experiments', SAMPLE_PROJECT.name]);
    });
    expect((await api.listCodeProjects({ limit: 50 })).data.map((p) => p.id)).toContain(SAMPLE_PROJECT.id);
  });

  it('pins a project and a folder from their menus, and each pin opens its target', async () => {
    const handle = mockApi();
    const { router } = renderHome(handle);
    await grid();
    fireEvent.click(
      await screen.findByRole('button', { name: t('code.deleteProject.rowActions', { name: SAMPLE_PROJECT.name }) }),
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.pinned.pin') }));
    fireEvent.click(screen.getByRole('button', { name: t('code.folders.actions', { name: 'Experiments' }) }));
    fireEvent.click(await screen.findByRole('menuitem', { name: t('code.pinned.pin') }));
    const pinned = await screen.findByRole('list', { name: t('code.pinned.regionLabel') });
    await waitFor(() => {
      expect(within(pinned).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
    });
    // The newest pin first: the folder, then the project.
    const rows = [...pinned.querySelectorAll(':scope > li')].map((row) => row.textContent);
    expect(rows[0]).toContain('Experiments');
    expect(rows[0]).toContain(t('code.pinned.folder'));
    expect(rows[1]).toContain(SAMPLE_PROJECT.name);
    expect(rows[1]).toContain(t('code.pinned.project'));
    // A pinned card's menu now offers Unpin.
    fireEvent.click(screen.getByRole('button', { name: t('code.folders.actions', { name: 'Experiments' }) }));
    expect(await screen.findByRole('menuitem', { name: t('code.pinned.unpin') })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    fireEvent.click(
      within(pinned).getByRole('button', { name: t('code.pinned.open', { title: SAMPLE_PROJECT.name }) }),
    );
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_PROJECT_PARAM)).toBe(SAMPLE_PROJECT.id);
    });
    await router.navigate('/code');
    const again = await screen.findByRole('list', { name: t('code.pinned.regionLabel') });
    fireEvent.click(
      await within(again).findByRole('button', { name: t('code.pinned.open', { title: 'Experiments' }) }),
    );
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_GROUP_PARAM)).toBe('group-experiments');
    });
  });
});
