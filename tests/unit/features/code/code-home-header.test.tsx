/**
 * The Code home's header on a phone (the accounts walks: at 390 px its labelled New chat, Import and New project
 * stacked over three rows with the bell and the picture on a row of their own). On the compact layout the three are
 * icon-only buttons, each named by its label (its tooltip too), in the same order, New project still the primary
 * one, and each still does what it did; wider layouts keep the labelled buttons. The empty projects list keeps its
 * labelled New project in the content.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { LayoutClass } from '../../../../src/app/shell/layout.ts';
import { t } from '../../../../src/copy/index.ts';
import { CODE_IMPORT_NEW, CODE_IMPORT_PARAM } from '../../../../src/features/code/params.ts';
import { ProjectList } from '../../../../src/features/code/views/ProjectList.tsx';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-layout');
  for (const handle of handles.splice(0)) handle.dispose();
});

function open(layout: LayoutClass) {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const { router } = renderRoutes([{ path: '/code', element: <ProjectList /> }], {
    services: createTestServices({ api: handle.client, apiHandle: handle }),
    layout: createFakeLayoutController(layout),
    initialEntries: ['/code'],
  });
  return { router, user: userEvent.setup() };
}

const ACTIONS = [t('code.chats.new'), t('code.imports.open'), t('code.projects.new')];

/** The header's page actions (the first group after the title), by accessible name, in order. */
async function headerActions(): Promise<HTMLElement[]> {
  const header = (await screen.findByRole('heading', { level: 1, name: t('shell.routes.code') })).closest('header');
  if (header === null) throw new Error('no header');
  return ACTIONS.map((name) => within(header).getByRole('button', { name }));
}

describe('the Code home header', () => {
  it('on a phone: New chat, Import and New project are icon-only, named by their labels, New project the primary', async () => {
    open('compact');
    const buttons = await headerActions();
    for (const [index, button] of buttons.entries()) {
      expect(button).toHaveAttribute('data-ui', 'icon-button');
      expect(button).toHaveAttribute('aria-label', ACTIONS[index]);
      // No visible label: the name is the aria-label alone.
      expect(button.textContent).toBe('');
    }
    // In the order they read wider, the primary last.
    expect(buttons[0]?.compareDocumentPosition(buttons[1] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(buttons[1]?.compareDocumentPosition(buttons[2] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(buttons[2]?.className).toMatch(/primary/);
    expect(buttons[0]?.className).not.toMatch(/primary/);
  });

  it('on a phone each icon still does its job: New project opens the form, Import opens the import', async () => {
    const { router, user } = open('compact');
    const [, importButton, newProject] = await headerActions();
    await user.click(newProject as HTMLElement);
    expect(await screen.findByRole('dialog', { name: t('code.projects.create.title') })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('code.projects.create.title') })).toBeNull();
    });
    await user.click(importButton as HTMLElement);
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?${CODE_IMPORT_PARAM}=${CODE_IMPORT_NEW}`);
    });
  });

  it.each<LayoutClass>(['medium', 'expanded'])('on %s the three keep their labels', async (layout) => {
    open(layout);
    for (const [index, button] of (await headerActions()).entries()) {
      expect(button).toHaveAttribute('data-ui', 'button');
      expect(button).toHaveTextContent(ACTIONS[index] ?? '');
    }
  });
});
