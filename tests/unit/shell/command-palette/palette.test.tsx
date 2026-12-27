/**
 * The ⌘K command palette (capability `commandPalette`, on by default): Mod+K and the rail's Search control open
 * it; "Go to" and the shell's actions are listed and run from the keyboard; the conversations search source finds
 * conversations through the API client; "?" opens the keyboard-shortcuts help listing the registry. The real
 * router and the MockBackend run in-process.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../src/api/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { AppSearchSource } from '../../../../src/app/features/derive.ts';
import { buildRoutes } from '../../../../src/app/router.tsx';
import { paths, SETTINGS_PARAM } from '../../../../src/app/route-paths.ts';
import { runSearch, searchConversations, searchSourcesFor } from '../../../../src/app/shell/command-palette/sources.ts';
import { t } from '../../../../src/copy/index.ts';
import { createShortcutRegistry } from '../../../../src/lib/keyboard.ts';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from '../harness.tsx';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    commandPalette: { enabled: true },
    messaging: { enabled: true },
  }),
);

const handles: ApiClientHandle[] = [];
const detach: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  for (const off of detach.splice(0)) off();
});

/** A page that is no feature's (the shell's not-found page): these tests hold whichever tabs are removed. */
const SHELL_PAGE = '/no-such-page';

function setup(path = SHELL_PAGE) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: null, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const services = createTestServices({ api: apiHandle.client, apiHandle });
  // Attached like App.tsx does, so real key presses reach the shortcuts.
  const shortcuts = createShortcutRegistry({ runtime: 'web', os: 'linux' });
  detach.push(shortcuts.attach(document));
  return renderRoutes(buildRoutes(false), {
    services,
    shortcuts,
    layout: createFakeLayoutController('expanded'),
    initialEntries: [path],
  });
}

const palette = () => screen.findByRole('dialog', { name: t('shell.palette.label') });
const searchBox = () => screen.getByRole('combobox', { name: t('shell.palette.label') });

describe('command palette', () => {
  it('Mod+K opens it on "Go to"; Enter on a typed action runs it (keyboard only)', async () => {
    const user = userEvent.setup();
    const { router } = setup();
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await palette();
    // Base UI moves focus in once the popup has mounted.
    await waitFor(() => {
      expect(searchBox()).toHaveFocus();
    });
    expect(within(dialog).getByText(t('shell.palette.groups.goTo'))).toBeInTheDocument();
    expect(
      within(dialog).getByRole('option', { name: t('shell.commands.goTo', { page: t('shell.routes.chat') }) }),
    ).toBeInTheDocument();

    await user.keyboard('open sett');
    await within(dialog).findByRole('option', { name: t('shell.palette.actions.settings') });
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).has(SETTINGS_PARAM)).toBe(true);
    });
  });

  it('the rail control opens it; searching finds conversations, Enter opens one', async () => {
    const user = userEvent.setup();
    const { router } = setup();
    const control = await screen.findByRole('button', { name: t('shell.palette.open') });
    expect(control).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    await user.click(control);
    const dialog = await palette();
    await user.type(searchBox(), 'markdown');
    const group = await within(dialog).findByText(t('shell.palette.sources.conversations'), {}, { timeout: 5_000 });
    expect(group).toBeInTheDocument();
    // Debounced, then the in-process backend answers: allow for a busy machine.
    const option = await within(dialog).findByRole('option', { name: /Markdown formatting tour/ }, { timeout: 5_000 });
    // The best match is highlighted (Enter runs it) once the list has settled.
    await waitFor(() => {
      expect(option).toHaveAttribute('data-highlighted');
    });
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(paths.conversation('conv-formatting'));
    });
  });

  it('"?" outside a text field opens the shortcuts help, which lists the registry', async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    await act(async () => {
      document.body.focus();
      await user.keyboard('?');
    });
    const help = await screen.findByRole('dialog', { name: t('shell.shortcuts.title') });
    expect(within(help).getByText(t('shell.shortcuts.names.palette'))).toBeInTheDocument();
    expect(within(help).getByText(t('shell.shortcuts.names.help'))).toBeInTheDocument();
  });
});

describe('search sources', () => {
  it('conversations: matches title or preview words, most recent first, linking to the conversation', async () => {
    const listConversations = vi.fn<ApiClient['listConversations']>(() =>
      Promise.resolve({
        data: [
          { id: 'a', title: 'Trip plans', preview: 'Lisbon in May' } as never,
          { id: 'b', title: 'Budget', preview: 'Trip costs' } as never,
          { id: 'c', title: 'Other', preview: '' } as never,
        ],
        prevCursor: null,
        nextCursor: null,
      }),
    );
    const api = createFakeApi({ listConversations });
    const results = await searchConversations('trip', new AbortController().signal, api);
    expect(results.map((result) => result.id)).toEqual(['b', 'a']);
    expect(results[0]?.action).toEqual({ kind: 'navigate', to: paths.conversation('b') });
    expect(await searchConversations('lisbon may', new AbortController().signal, api)).toHaveLength(1);
  });

  it('a failing source is left out; the others still answer', async () => {
    const ok: AppSearchSource = {
      id: 'x.ok',
      featureId: 'chat',
      titleKey: 'shell.routes.chat',
      search: () => Promise.resolve([{ id: '1', title: 'One', action: { kind: 'navigate', to: '/x' } }]),
    };
    const broken: AppSearchSource = { ...ok, id: 'x.broken', search: () => Promise.reject(new Error('down')) };
    const found = await runSearch([broken, ok], 'o', new AbortController().signal, createFakeApi({}));
    expect(found.map((entry) => entry.source.id)).toEqual(['x.ok']);
  });

  it('the shell’s sources apply only while their feature is enabled', () => {
    expect(searchSourcesFor(['settings'], []).map((source) => source.id)).toEqual([]);
    expect(searchSourcesFor(['chat'], []).map((source) => source.id)).toEqual(['shell.conversations']);
  });
});
