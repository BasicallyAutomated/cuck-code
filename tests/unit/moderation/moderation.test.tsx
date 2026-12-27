/**
 * Trust and safety's app glue (src/app/moderation): the report flow (reasons for the target, "also block", the
 * receipt), Settings › Blocked people (Unblock) and Your reports (status and outcome), the settings sections it
 * contributes, and which notifications it silences.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification, ReportTarget } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { BlockedPeopleSection } from '../../../src/app/moderation/BlockedPeopleSection.tsx';
import { ReportFlow } from '../../../src/app/moderation/ReportFlow.tsx';
import { ReportsSection } from '../../../src/app/moderation/ReportsSection.tsx';
import { silenced } from '../../../src/app/shell/notifications/system-notifications.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { MODERATION_PEOPLE } from '../../../src/mocks/moderation.mock.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    moderation: { report: true, blockMute: true, outputSafety: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function mount(node: React.ReactNode) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const api = apiHandle.client;
  const spies = { createReport: vi.spyOn(api, 'createReport'), unblockPerson: vi.spyOn(api, 'unblockPerson') };
  render(
    <TestProviders services={createTestServices({ api, apiHandle })}>
      <MemoryRouter>{node}</MemoryRouter>
    </TestProviders>,
  );
  return { api, spies };
}

describe('the report flow', () => {
  const target: ReportTarget = { kind: 'person', id: MODERATION_PEOPLE.sam.id };

  it('offers the reasons for the target, sends the report with "also block", then the receipt', async () => {
    const user = userEvent.setup();
    const { api, spies } = mount(
      <ReportFlow
        target={target}
        title={t('moderation.report.person', { name: 'Sam Rivera' })}
        person="Sam Rivera"
        onClose={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: t('moderation.report.person', { name: 'Sam Rivera' }) });
    // A person can be reported for impersonation (registry: person targets), with the reasons' help.
    expect(
      within(dialog).getByRole('radio', { name: t('moderation.reasons.impersonation.label') }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: t('moderation.reasons.harassment.label') }));
    await user.click(
      within(dialog).getByRole('checkbox', { name: t('moderation.report.block', { name: 'Sam Rivera' }) }),
    );
    expect(within(dialog).getByRole('link', { name: t('moderation.contact.email') })).toHaveAttribute(
      'href',
      'mailto:safety@example.com',
    );
    await user.click(within(dialog).getByRole('button', { name: t('ui.moderation.submit') }));
    expect(spies.createReport).toHaveBeenCalledWith({ target, reason: 'harassment', details: '', alsoBlock: true });
    expect(await within(dialog).findByText(t('moderation.report.receipt.title'))).toBeInTheDocument();
    expect(screen.getByText(t('moderation.report.receipt.blocked', { name: 'Sam Rivera' }))).toBeInTheDocument();
    expect((await api.listBlockedPeople()).blocks.map((block) => block.personId)).toContain(target.id);
  });

  it('a file has no "also block", and not the person-only reasons', async () => {
    mount(
      <ReportFlow
        target={{ kind: 'file', id: 'f-1' }}
        title={t('moderation.report.file')}
        person={null}
        onClose={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: t('moderation.report.file') });
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByRole('radio', { name: t('moderation.reasons.impersonation.label') })).toBeNull();
  });
});

describe('settings sections', () => {
  it('Blocked people: the seed, then Unblock', async () => {
    const { spies } = mount(<BlockedPeopleSection />);
    const list = await screen.findByRole('list', { name: t('moderation.settings.blocked.label') });
    expect(list).toHaveTextContent(MODERATION_PEOPLE.rook.displayName);
    await userEvent.click(within(list).getByRole('button', { name: t('ui.moderation.unblock') }));
    expect(spies.unblockPerson).toHaveBeenCalledWith(MODERATION_PEOPLE.rook.id);
    await waitFor(() => {
      expect(screen.getByText(t('moderation.settings.blocked.empty'))).toBeInTheDocument();
    });
  });

  it('Your reports: newest first, with status and outcome', async () => {
    mount(<ReportsSection />);
    const list = await screen.findByRole('list', { name: t('moderation.settings.reports.label') });
    expect(list).toHaveTextContent(t('moderation.outcomes.suspended'));
    expect(list).toHaveTextContent(t('ui.moderation.reportStatus.received'));
  });

  it('are contributed while the switches are on', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    expect(ids).toEqual(expect.arrayContaining(['moderation-blocked', 'moderation-reports']));
  });
});

describe('silenced notifications', () => {
  const note = (fields: Partial<AppNotification>): AppNotification => ({
    id: 'n-1',
    kind: 'message',
    title: 'Sam',
    body: 'Hi',
    createdAt: '2026-10-01T00:00:00.000Z',
    readAt: null,
    ...fields,
  });
  const mute = (kind: 'conversation' | 'person', id: string) => ({
    id: `m-${id}`,
    target: { kind, id },
    label: id,
    createdAt: '2026-10-01T00:00:00.000Z',
    until: null,
  });

  it('a muted conversation, a muted person and a blocked person never notify', () => {
    const none = new Set<string>();
    expect(silenced(note({ conversationId: 'c-1' }), [mute('conversation', 'c-1')], none)).toBe(true);
    expect(silenced(note({ actorId: 'p-1' }), [mute('person', 'p-1')], none)).toBe(true);
    expect(silenced(note({ actorId: 'p-2' }), [], new Set(['p-2']))).toBe(true);
    expect(silenced(note({ actorId: 'p-3', conversationId: 'c-2' }), [mute('conversation', 'c-1')], none)).toBe(false);
  });
});
