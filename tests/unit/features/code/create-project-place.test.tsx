/**
 * Where a new project lives (accounts phase 3c; 2026-12-04), against the in-process MockBackend: in the
 * Personal view it is personal (no choice to make, and the dialog says it stays theirs until shared); in a shared
 * organisation's view the person picks the organisation (the default) or Personal; while the organisations are
 * unknown the dialog sends no scope (the engine decides, as before).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../../src/api/client.ts';
import type { MyOrganizationList } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { MY_ORGANIZATIONS, SHARED_ORGANIZATION } from '../../../../src/mocks/organizations.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createTestServices, renderRoutes } from '../../shell/harness.tsx';

// Organisations and their views exist where the build has people (`code.localMode`): pinned on.
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const handle of handles.splice(0)) handle.dispose();
});

function open(organizations?: () => Promise<MyOrganizationList>) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const api = handle.client;
  if (organizations !== undefined) vi.spyOn(api, 'listMyOrganizations').mockImplementation(organizations);
  const create = vi.spyOn(api, 'createCodeProject');
  const { router } = renderRoutes([{ path: '/code', element: <ProjectList /> }], {
    services: createTestServices({ api, apiHandle: handle }),
    initialEntries: ['/code'],
  });
  return { create, router, user: userEvent.setup() };
}

async function newProject(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: t('code.projects.new') }));
  const dialog = await screen.findByRole('dialog', { name: t('code.projects.create.title') });
  await user.type(within(dialog).getByRole('textbox', { name: t('code.projects.create.name') }), name);
  return dialog;
}

const placeGroup = (dialog: HTMLElement) =>
  within(dialog).queryByRole('radiogroup', { name: t('code.projects.create.place') });

describe('New project: where it lives', () => {
  it('in the Personal view, makes a personal project, with no choice to make', async () => {
    const { create, user } = open();
    // The organisations have answered (the mock acts in the person's personal organisation).
    const dialog = await newProject(user, 'Diary');
    await waitFor(() => {
      expect(within(dialog).getByText(t('code.projects.create.personalHint'))).toBeInTheDocument();
    });
    expect(placeGroup(dialog)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: t('code.projects.create.submit') }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({ name: 'Diary', scope: 'personal', source: { kind: 'sample' } });
    });
  });

  it('in a shared organisation’s view, makes the organisation’s by default, or a personal one when picked', async () => {
    const inNorthwind = () =>
      Promise.resolve<MyOrganizationList>({ organizations: MY_ORGANIZATIONS, currentId: SHARED_ORGANIZATION.id });
    const { create, user, router } = open(inNorthwind);
    let dialog = await newProject(user, 'Storefront');
    const group = await waitFor(() => {
      const found = placeGroup(dialog);
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(within(group).getByRole('radio', { name: SHARED_ORGANIZATION.name })).toBeChecked();
    expect(within(group).getByRole('radio', { name: t('code.projects.create.placePersonal') })).not.toBeChecked();
    expect(within(dialog).queryByText(t('code.projects.create.personalHint'))).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: t('code.projects.create.submit') }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({ name: 'Storefront', scope: 'org', source: { kind: 'sample' } });
    });

    // Back on the home, a second one, personal this time.
    await router.navigate('/code');
    dialog = await newProject(user, 'Notes');
    await user.click(within(dialog).getByRole('radio', { name: t('code.projects.create.placePersonal') }));
    await user.click(within(dialog).getByRole('button', { name: t('code.projects.create.submit') }));
    await waitFor(() => {
      expect(create).toHaveBeenLastCalledWith({ name: 'Notes', scope: 'personal', source: { kind: 'sample' } });
    });
  });

  it('while the organisations are unknown (they failed), sends no scope: the engine decides', async () => {
    const failed = () =>
      Promise.reject(new ApiRequestError({ code: 'unavailable', message: 'down', requestId: 'r', retryable: true }));
    const { create, user } = open(failed);
    const dialog = await newProject(user, 'Anywhere');
    expect(placeGroup(dialog)).toBeNull();
    expect(within(dialog).queryByText(t('code.projects.create.personalHint'))).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: t('code.projects.create.submit') }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({ name: 'Anywhere', source: { kind: 'sample' } });
    });
  });
});
