/**
 * A1b.12: the memory screens (My memories, a project's notes, the Memory module's full list: the app's memories, for
 * the local owner) in their four states, with the filters and the actions the server decides on, against the in-process MockBackend (src/mocks/memory.mock.ts).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { t } from '../../../src/copy/index.ts';
import { MemoryNotes, type MemoryNotesMode } from '../../../src/app/memory/MemoryNotes.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderNotes(
  mode: MemoryNotesMode,
  scenario: MockScenario = { global: 'populated', endpoints: {} },
  projectId?: string,
) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <MemoryRouter>
        <MemoryNotes mode={mode} {...(projectId === undefined ? {} : { projectId })} />
      </MemoryRouter>
    </TestProviders>,
  );
}

const region = (mode: MemoryNotesMode) => screen.findByRole('region', { name: t(`memory.notes.region.${mode}`) });

describe('A1b.12 the four states', () => {
  it('populated: the published notes, each with its kind and source', async () => {
    renderNotes('mine');
    await screen.findByText('Prefers short answers with the command first.');
    // In the list (the kind filter above it names the same kinds).
    expect(within(await region('mine')).getByText(t('memory.notes.kinds.preference'))).toBeVisible();
  });

  it('empty: says what will appear here, and offers no list', async () => {
    renderNotes('mine', { global: 'empty', endpoints: {} });
    expect(await screen.findByText(t('memory.notes.empty.notes.title'))).toBeVisible();
    expect(screen.queryByRole('list', { name: t('memory.notes.list.notes') })).toBeNull();
  });

  it('error: names the failure and retries', async () => {
    renderNotes('mine', { global: 'populated', endpoints: { listSharedMemories: { variant: 'error' } } });
    expect(await screen.findByText(t('memory.notes.errorTitle'))).toBeVisible();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeVisible();
  });

  it('loading: shows the region busy before any note', async () => {
    renderNotes('mine', { global: 'populated', endpoints: { listSharedMemories: { variant: 'loading' } } });
    expect(await region('mine')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('Prefers short answers with the command first.')).toBeNull();
  });
});

describe("A1b.12 a project's notes", () => {
  it("lists only that project's notes, and says so when there are none", async () => {
    renderNotes('project', { global: 'populated', endpoints: {} }, 'project-001');
    await screen.findByText('Migrations run before every deploy; the staging database resets nightly.');
    expect(screen.queryByText('Prefers short answers with the command first.')).toBeNull();
    cleanup();
    renderNotes('project', { global: 'populated', endpoints: {} }, 'project-without-notes');
    expect(await screen.findByText(t('memory.notes.empty.notes.title'))).toBeVisible();
  });
});

describe('A1b.12 the actions', () => {
  it('Waiting for review lists the parked note, and publishing it removes it from the queue', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    await user.click(await screen.findByRole('tab', { name: new RegExp(t('memory.notes.tabs.review')) }));
    const row = await screen.findByText('The vendor prefers invoices on the first of the month.');
    expect(row).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^Publish note/ }));
    await screen.findByText(t('memory.notes.empty.review.title'));
  });

  it('a note the viewer cannot edit has no edit or forget actions; one they can edit has both', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    const own = (
      await screen.findByText('Migrations run before every deploy; the staging database resets nightly.')
    ).closest('li');
    const theirs = (
      await screen.findByText('Invoices are approved by the project manager before they are posted.')
    ).closest('li');
    expect(own).not.toBeNull();
    expect(theirs).not.toBeNull();
    // One More menu per row instead of a row of buttons.
    expect(within(own as HTMLElement).queryByRole('button', { name: /^Edit note/ })).toBeNull();
    await user.click(within(own as HTMLElement).getByRole('button', { name: /^More actions/ }));
    expect(await screen.findByRole('menuitem', { name: t('settings.memory.row.edit') })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: t('settings.memory.row.forget') })).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(within(theirs as HTMLElement).getByRole('button', { name: /^More actions/ }));
    expect(await screen.findByRole('menuitem', { name: t('settings.memory.row.history') })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: t('settings.memory.row.edit') })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: t('settings.memory.row.forget') })).toBeNull();
  });

  it('opens a note history with who changed it', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    const row = (
      await screen.findByText('Migrations run before every deploy; the staging database resets nightly.')
    ).closest('li');
    await user.click(within(row as HTMLElement).getByRole('button', { name: /^More actions/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('settings.memory.row.history') }));
    expect(await screen.findByRole('dialog', { name: t('memory.notes.historyTitle') })).toBeVisible();
  });

  it('names the tabs’ counts for what they are (pinned notes are not unread)', async () => {
    renderNotes('mine');
    await screen.findByText('Prefers short answers with the command first.');
    const pinned = screen.getByRole('tab', { name: /^Pinned/ });
    expect(pinned.textContent).not.toMatch(/unread/);
    expect(pinned).not.toHaveAccessibleName(/unread/);
  });
});

describe("A1b.12 the app's memories (the Memory module's full list)", () => {
  const personNote = 'Prefers short answers with the command first.';
  const projectNote = 'Migrations run before every deploy; the staging database resets nightly.';
  const appNote = 'Invoices are approved by the project manager before they are posted.';

  it('is no longer a settings section: Settings holds the switch and a count, the Memory module the list', () => {
    expect(SHELL_SETTINGS_SECTIONS.find((s) => s.id === 'memory-all')).toBeUndefined();
  });

  it('lists every anchor, each row saying where it applies', async () => {
    renderNotes('all');
    await screen.findByText(personNote);
    expect(screen.getByText(projectNote)).toBeVisible();
    expect(screen.getByText(appNote)).toBeVisible();
    const row = screen.getByText(appNote).closest('li');
    expect(within(row as HTMLElement).getByText(t('memory.notes.anchors.organization'))).toBeVisible();
  });

  it('filters by where a note applies, and by its words', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    await screen.findByText(personNote);
    await user.selectOptions(
      screen.getByRole('combobox', { name: t('memory.notes.anchor') }),
      t('memory.notes.anchors.project'),
    );
    // The previous page stays on screen while the filtered one loads.
    await waitFor(() => {
      expect(screen.queryByText(personNote)).toBeNull();
    });
    expect(screen.getByText(projectNote)).toBeVisible();
    expect(screen.queryByText(appNote)).toBeNull();
    await user.selectOptions(
      screen.getByRole('combobox', { name: t('memory.notes.anchor') }),
      t('memory.notes.anyAnchor'),
    );
    await user.type(screen.getByRole('searchbox', { name: t('memory.notes.search') }), 'invoices');
    await waitFor(() => {
      expect(screen.queryByText(personNote)).toBeNull();
    });
    expect(screen.getByText(appNote)).toBeVisible();
  });

  it('a note can be added by hand to My memories (no screen could add one, overnight 2026-11-19)', async () => {
    const user = userEvent.setup();
    renderNotes('mine');
    await screen.findByText(personNote);
    await user.click(screen.getByRole('button', { name: t('memory.notes.add') }));
    await user.type(screen.getByRole('textbox', { name: t('memory.dialog.textLabel') }), 'The canary is periwinkle-42');
    await user.click(screen.getByRole('button', { name: t('memory.dialog.add') }));
    expect(await screen.findByText(t('memory.notes.done.create'))).toBeInTheDocument();
  });

  it('My memories can be searched by its words, with no "where it applies" filter (only the app-wide view has it)', async () => {
    renderNotes('mine');
    await screen.findByText(personNote);
    expect(screen.queryByRole('combobox', { name: t('memory.notes.anchor') })).toBeNull();
    // Lab › Memory had no search box (overnight 2026-11-19).
    expect(screen.getByRole('searchbox', { name: t('memory.notes.search') })).toBeInTheDocument();
  });
});

describe('A1b.12 a row redraws what changed (rows are memoized)', () => {
  const note = 'Migrations run before every deploy; the staging database resets nightly.';
  const rowOf = async (text: string): Promise<HTMLElement> => {
    const row = (await screen.findByText(text)).closest('li');
    if (row === null) throw new Error(`no row for ${text}`);
    return row;
  };

  it('an edited note shows its new text, and a pin shows (or drops) its badge', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    // Pin (or unpin): the row's badge follows.
    await user.click(within(await rowOf(note)).getByRole('button', { name: /^More actions/ }));
    const unpin = screen.queryByRole('menuitem', { name: t('settings.memory.row.unpin') });
    const wasPinned = unpin !== null;
    await user.click(unpin ?? (await screen.findByRole('menuitem', { name: t('settings.memory.row.pin') })));
    await waitFor(async () => {
      const badge = within(await rowOf(note)).queryByText(t('memory.notes.pinned'));
      if (wasPinned) expect(badge).toBeNull();
      else expect(badge).not.toBeNull();
    });
    // Edit: the same row (same id) now reads the new text.
    await user.click(within(await rowOf(note)).getByRole('button', { name: /^More actions/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('settings.memory.row.edit') }));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('textbox', { name: new RegExp(t('memory.dialog.textLabel')) });
    await user.clear(field);
    await user.type(field, 'Migrations run after the backup.');
    await user.click(within(dialog).getByRole('button', { name: t('memory.dialog.save') }));
    expect(await screen.findByText('Migrations run after the backup.')).toBeVisible();
    expect(screen.queryByText(note)).toBeNull();
  });

  it('the More menu opens from the keyboard with focus inside it, and Escape returns focus to its button', async () => {
    const user = userEvent.setup();
    renderNotes('all');
    const row = await rowOf(note);
    within(row)
      .getByRole('button', { name: /^More actions/ })
      .focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    await waitFor(() => {
      expect(menu.contains(document.activeElement)).toBe(true);
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(within(row).getByRole('button', { name: /^More actions/ }));
    });
  });
});
