/**
 * CAPABILITIES.approvals switched the other way (pinned): `inbox` on (no tab: the feature's inbox button beside the
 * bell opens the center), `trustPolicies` off (no Settings section), `bulkApprove` off (no selection, no batch bar), `oneTap` off (the
 * routing is never asked for). The defaults are covered by center.test.tsx and page.test.tsx.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalsInboxTool } from '../../../../src/features/approvals/InboxTool.tsx';
import { t } from '../../../../src/copy/index.ts';
import { feature } from '../../../../src/features/approvals/feature.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { renderCenter } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    approvals: { inbox: true, trustPolicies: false, bulkApprove: false, oneTap: false, agentMail: false },
  }),
);

// jsdom has no layout: the queue row scrolls the open request into view.
Element.prototype.scrollIntoView = vi.fn();

describe('approvals, switched the other way', () => {
  it('has no tab and no settings section; the inbox button opens the center', async () => {
    expect(feature.nav).toBeUndefined();
    expect(feature.settingsSections).toBeUndefined();
    // The shell shows the feature's inbox button beside the bell (FeatureShellTool), lazy-loaded.
    expect((await feature.shellTool?.load())?.Tool).toBe(ApprovalsInboxTool);
    const { handle, api } = renderCenter();
    await screen.findByRole('list', { name: t('approvals.list.label') });
    const services = createTestServices({ api, apiHandle: handle });
    const inbox = render(
      <TestProviders services={services}>
        <MemoryRouter>
          <ApprovalsInboxTool placement="header" />
        </MemoryRouter>
      </TestProviders>,
    );
    expect(within(inbox.container).getByRole('button', { name: t('approvals.inbox.open') })).toBeInTheDocument();
  });

  it('decides one at a time and never asks for the one-tap routing', async () => {
    const { api } = renderCenter();
    const routing = vi.spyOn(api, 'getApprovalRouting');
    const list = await screen.findByRole('list', { name: t('approvals.list.label') });
    expect(within(list).queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('region', { name: t('ui.approval.batch.label') })).toBeNull();
    expect(routing).not.toHaveBeenCalled();
  });
});
