/**
 * The fleet board's Merge checks panel (A3.31): per merge, the checks it ran with their reasons and the tests they
 * run, the ones it skipped behind a toggle with what each reads; the empty, error and loading states; and a server
 * that does not record merge checks is told apart from a failure.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { MergeChecksData } from '../../../api/contract/index.ts';
import { ApiRequestError, type ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { createMergeChecksMocks } from '../../../mocks/merge-checks.mock.ts';
import { apiError } from '../../../mocks/errors.ts';
import { createTestServices, TestProviders } from '../../../../tests/unit/shell/harness.tsx';
import { MergeChecks } from './MergeChecks.tsx';

const variants = createMergeChecksMocks().getMergeChecks;

afterEach(cleanup);

function renderWith(answer: () => Promise<MergeChecksData>) {
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getMergeChecks') return answer;
      return () => Promise.reject(new Error('not in this test'));
    },
  });
  render(
    <TestProviders services={createTestServices({ api })}>
      <MergeChecks />
    </TestProviders>,
  );
}

describe('the Merge checks panel', () => {
  it('shows what each merge ran and why, and what it skipped behind a toggle', async () => {
    renderWith(() => Promise.resolve(variants.populated));
    expect(await screen.findByText('fix: the extensions test waits for its panel')).toBeTruthy();
    const ran = screen.getAllByLabelText(t('mergeChecks.ran', { count: 6 }))[0] as HTMLElement;
    expect(within(ran).getByText('runs tests/unit/features/code/extensions.test.tsx')).toBeTruthy();
    expect(within(ran).getByText(t('mergeChecks.scope', { scope: 'code' }))).toBeTruthy();
    expect(within(ran).queryByText('generators-*')).toBeNull();
    expect(screen.getByText(/^ce51a496 from e6fc596d · 1 changed · /)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: t('mergeChecks.showSkipped') })[0] as HTMLElement);
    const skipped = await screen.findByLabelText(t('mergeChecks.skipped', { count: 4 }));
    expect(
      within(skipped).getByText('not reached: it reads scripts/gen, the feature list and files holding a @gen anchor'),
    ).toBeTruthy();
    expect(screen.getByText(t('mergeChecks.outsideGate', { checks: 'check:containers' }))).toBeTruthy();
  });

  it('says so when there are no merges yet', async () => {
    renderWith(() => Promise.resolve(variants.empty));
    expect(await screen.findByText(t('mergeChecks.empty.title'))).toBeTruthy();
  });

  it('shows the error with a retry', async () => {
    renderWith(() => Promise.reject(new ApiRequestError(variants.error.error)));
    expect(await screen.findByText(t('mergeChecks.errorTitle'))).toBeTruthy();
    const region = screen.getByRole('region', { name: t('mergeChecks.regionLabel') });
    expect(within(region).getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('a server that does not record them says it does not, not that it failed', async () => {
    renderWith(() => Promise.reject(new ApiRequestError(apiError('not_found', 'No route.', 'req-1', false).error)));
    await waitFor(() => {
      expect(screen.getByText(t('mergeChecks.unavailable'))).toBeTruthy();
    });
    expect(screen.queryByText(t('mergeChecks.errorTitle'))).toBeNull();
  });

  it('is loading until the answer comes', () => {
    renderWith(() => new Promise<MergeChecksData>(() => undefined));
    expect(screen.getByRole('region', { name: t('mergeChecks.regionLabel') }).getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(t('mergeChecks.empty.title'))).toBeNull();
  });
});
