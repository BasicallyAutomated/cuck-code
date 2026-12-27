/**
 * The approvals center against the in-process MockBackend, inside a memory router (`/approvals/:approvalId?`, the view
 * in `?view=`), with the shortcut registry attached to the document (the center's J / K / A / R / E / C keys).
 */
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import type { LayoutClass } from '../../../../src/app/shell/index.ts';
import { Component as ApprovalsRoute } from '../../../../src/features/approvals/route.tsx';
import { APPROVAL_PARAM } from '../../../../src/features/approvals/params.ts';
import { createShortcutRegistry } from '../../../../src/lib/keyboard.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
const detach: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  for (const off of detach.splice(0)) off();
});

export function renderCenter(path: string = paths.route('approvals'), layout: LayoutClass = 'expanded') {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const shortcuts = createShortcutRegistry({ runtime: services.platform.kind, os: services.platform.os });
  detach.push(shortcuts.attach(document));
  const rendered = renderRoutes(
    [{ path: `${paths.route('approvals')}/:${APPROVAL_PARAM}?`, element: <ApprovalsRoute /> }],
    {
      services,
      layout: createFakeLayoutController(layout),
      shortcuts,
      initialEntries: [path],
    },
  );
  return Object.assign(rendered, { handle, services, shortcuts, api: handle.client });
}
