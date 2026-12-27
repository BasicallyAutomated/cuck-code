/**
 * A notification about a feature's item (`subject`, a task) opens through the enabled feature that declares that
 * subject kind in its manifest; without such a feature it only gets marked read.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '../../../../src/api/contract/index.ts';
import type { AppNotificationKind } from '../../../../src/app/features/derive.ts';
import { NotificationPanel } from '../../../../src/app/shell/notifications/NotificationPanel.tsx';
import { createFakeApi, createTestServices, TestProviders } from '../harness.tsx';

afterEach(cleanup);

const REVIEW: AppNotification = {
  id: 'n-1',
  kind: 'review',
  title: 'Scribe asks you to review WEB-3',
  body: 'Draft the release notes',
  createdAt: '2026-09-30T14:00:00.000Z',
  readAt: null,
  subject: { kind: 'task', id: 'task-web-3', parentId: 'project-web' },
};

const TASK_KIND: AppNotificationKind = {
  // A stand-in feature's kind (the shell test must not depend on a removable tab).
  id: 'sample.assignment',
  featureId: 'chat',
  titleKey: 'shell.routes.chat',
  icon: 'routeTasks',
  subject: 'task',
  open: (subject) => `/projects/${subject.parentId ?? ''}?task=${subject.id}`,
};

function setup(kinds: readonly AppNotificationKind[]) {
  const onDone = vi.fn();
  const markNotificationsRead = vi.fn(() => Promise.resolve({ unreadCount: 0 }));
  const api = createFakeApi({
    listNotifications: () => Promise.resolve({ data: [REVIEW], prevCursor: null, nextCursor: null }),
    getNotificationCount: () => Promise.resolve({ unreadCount: 1 }),
    markNotificationsRead,
    subscribe: () => () => undefined,
  });
  const router = createMemoryRouter(
    [
      { path: '/', element: <NotificationPanel onDone={onDone} kinds={kinds} /> },
      { path: '/projects/:projectId', element: <p>project page</p> },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <TestProviders services={createTestServices({ api })}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { onDone, markNotificationsRead, router };
}

describe('notification subjects', () => {
  it('opens the item through the feature that declares the subject kind', async () => {
    const { onDone, router } = setup([TASK_KIND]);
    await userEvent.click(
      (await screen.findAllByRole('button', { name: new RegExp(`${REVIEW.title}$`) }))[0] as HTMLElement,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/project-web');
    });
    expect(router.state.location.search).toBe('?task=task-web-3');
    expect(onDone).toHaveBeenCalled();
  });

  it('without that feature, the notification is only marked read', async () => {
    const { onDone, markNotificationsRead, router } = setup([]);
    await userEvent.click(
      (await screen.findAllByRole('button', { name: new RegExp(`${REVIEW.title}$`) }))[0] as HTMLElement,
    );
    await waitFor(() => {
      expect(markNotificationsRead).toHaveBeenCalled();
    });
    expect(router.state.location.pathname).toBe('/');
    expect(onDone).not.toHaveBeenCalled();
  });
});
