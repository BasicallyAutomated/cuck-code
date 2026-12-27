/**
 * The attention page (A2b.7, A2b.12, A2b.14) in its four states for both views, against the real MockBackend run
 * in-process; and the inbox's own behaviour: the rows, the summary, answering a batch in place.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { AttentionPage } from '../../../../src/features/attention/AttentionPage.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { pageTitle } from '../../pages/page-states.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

type Variant = 'empty' | 'error' | 'loading';

function open(view: 'inbox' | 'brief', variant?: Variant) {
  const endpoint = view === 'inbox' ? 'getAttention' : 'getMorningBrief';
  const scenario: MockScenario = {
    global: 'populated',
    endpoints: variant === undefined ? {} : { [endpoint]: { variant } },
  };
  const apiHandle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <MemoryRouter initialEntries={[view === 'brief' ? '/attention?view=brief' : '/attention']}>
        <AttentionPage />
      </MemoryRouter>
    </TestProviders>,
  );
}

describe('attention page · inbox', () => {
  it('lists what waits, with its kind, urgency and unread marks, and the summary', async () => {
    open('inbox');
    expect(screen.getByRole('heading', { level: 1, name: pageTitle('attention') })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: t('attention.inbox.listLabel') });
    // Direct children only: each row's meta line holds list items of its own.
    const rows = Array.from(list.children);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('Permission needed: Fix the login redirect');
    expect(rows[0]).toHaveTextContent(t('attention.kinds.permission'));
    expect(rows[0]).toHaveTextContent(t('attention.inbox.urgent'));
    expect(screen.getByText(/5 things wait on you/u)).toBeInTheDocument();
    expect(screen.getByText(/3 unread/u)).toBeInTheDocument();
  });

  it('says plainly that nothing waits', async () => {
    open('inbox', 'empty');
    expect(await screen.findByText(t('attention.inbox.empty.title'))).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: t('attention.inbox.listLabel') })).not.toBeInTheDocument();
  });

  it('shows the error with a retry', async () => {
    open('inbox', 'error');
    expect(await screen.findByText(t('attention.errorTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });

  it('shows the loading state first, under its heading', async () => {
    open('inbox', 'loading');
    const region = await screen.findByRole('region', { name: t('attention.regionLabel') });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('answers a batch in place: another option makes a follow-up task, and says so', async () => {
    open('inbox');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('attention.inbox.answer') }));
    expect(await screen.findByText(t('attention.batch.heading'))).toBeInTheDocument();
    expect(screen.getAllByText(t('attention.batch.assumed')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: 'Production' }));
    await user.click(screen.getAllByRole('button', { name: t('attention.batch.submit') })[0] as HTMLElement);
    await waitFor(() => {
      expect(screen.getByText(/Follow-up task made/u)).toBeInTheDocument();
    });
  });
});

describe('attention page · morning brief', () => {
  it('shows what finished, what failed, what waits and what it cost', async () => {
    open('brief');
    expect(await screen.findByText(t('attention.brief.finished'))).toBeInTheDocument();
    expect(screen.getByText('Add the export button')).toBeInTheDocument();
    expect(screen.getByText(t('attention.brief.failed'))).toBeInTheDocument();
    expect(screen.getByText('Upgrade the build tool')).toBeInTheDocument();
    expect(screen.getByText(/\$4\.82 across 138 model calls/u)).toBeInTheDocument();
    expect(screen.getByText(/2 calls had no price/u)).toBeInTheDocument();
  });

  it('says a quiet night is quiet', async () => {
    open('brief', 'empty');
    expect(await screen.findByText(t('attention.brief.quiet.title'))).toBeInTheDocument();
    expect(screen.queryByText(t('attention.brief.finished'))).not.toBeInTheDocument();
  });

  it('shows the error with a retry', async () => {
    open('brief', 'error');
    expect(await screen.findByText(t('attention.brief.errorTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });

  it('shows the loading state first, under its heading', async () => {
    open('brief', 'loading');
    const region = await screen.findByRole('region', { name: t('attention.briefRegionLabel') });
    expect(region).toHaveAttribute('aria-busy', 'true');
  });
});
