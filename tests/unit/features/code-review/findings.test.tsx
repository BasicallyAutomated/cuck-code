/**
 * The Review panel's reviewer findings (A5.48), rendered from the mock data: the precision line and its threshold,
 * "For you" lists only the findings the reviewer stood behind and nobody decided yet, "All" lists every fate, and
 * Confirm / Dismiss decide the finding they name.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeReviewFindings } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { FindingsList } from '../../../../src/features/code/views/review/findings/FindingsSection.tsx';
import { isOpen } from '../../../../src/features/code/views/review/findings/use-findings.ts';
import { createCodeReviewMocks } from '../../../../src/mocks/code-review.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

const VIEW = createCodeReviewMocks().listCodeReviewFindings.populated;

const rows = (): number => document.querySelectorAll('[data-ui="list-row"]').length;

function renderList(view: CodeReviewFindings, onDecide = vi.fn()) {
  render(
    <TestProviders services={createTestServices()}>
      <FindingsList view={view} deciding={null} onDecide={onDecide} />
    </TestProviders>,
  );
  return onDecide;
}

describe('the reviewer findings', () => {
  it('shows the precision and, for you, only the open findings it stood behind', () => {
    renderList(VIEW);
    expect(screen.getByText(t('codeReview.precision.unknown', { decided: 1, min: 5 }))).toBeTruthy();
    expect(screen.getByText(t('codeReview.precision.threshold.low'))).toBeTruthy();
    const open = VIEW.findings.filter(isOpen);
    expect(open.map((finding) => finding.id)).toEqual(['review-finding-1', 'review-finding-2']);
    expect(rows()).toBe(open.length);
    expect(screen.queryByText(t('codeReview.fate.refuted'))).toBeNull();
  });

  it('All lists every fate; Confirm and Dismiss decide the finding they name', async () => {
    const onDecide = renderList(VIEW);
    await userEvent.click(screen.getByRole('button', { name: t('codeReview.show.all') }));
    expect(rows()).toBe(VIEW.findings.length);
    expect(screen.getByText(t('codeReview.fate.refuted'))).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: t('codeReview.dismissLabel', { where: 'src/math/divide.ts:14' }) }),
    );
    expect(onDecide).toHaveBeenCalledWith('review-finding-1', 'dismissed');
    await userEvent.click(
      screen.getByRole('button', { name: t('codeReview.confirmLabel', { where: 'src/math/round.ts:8' }) }),
    );
    expect(onDecide).toHaveBeenCalledWith('review-finding-2', 'confirmed');
    // A decided or refuted finding offers no decision.
    expect(
      screen.queryByRole('button', { name: t('codeReview.confirmLabel', { where: 'src/math/add.ts:5' }) }),
    ).toBeNull();
  });

  it('a project with precision under the floor says what it sends back', () => {
    renderList({
      ...VIEW,
      precision: { ...VIEW.precision, confirmed: 1, dismissed: 5, precision: 1 / 6, threshold: 'high' },
    });
    expect(screen.getByText(t('codeReview.precision.known', { percent: 17, decided: 6 }))).toBeTruthy();
    expect(screen.getByText(t('codeReview.precision.threshold.high'))).toBeTruthy();
  });

  it('says when the latest review read only part of the change, or had no diff; shows the coder’s note', () => {
    renderList(VIEW);
    expect(screen.getByText(t('codeReview.lastRun.truncated'))).toBeTruthy();
    const note = VIEW.findings.find((finding) => finding.coderNote !== null)?.coderNote ?? '';
    expect(screen.getByText(t('codeReview.coderNote', { note }))).toBeTruthy();
    cleanup();
    renderList({
      ...VIEW,
      lastRun: VIEW.lastRun === null ? null : { ...VIEW.lastRun, outcome: 'no-diff', truncated: false },
    });
    expect(screen.getByText(t('codeReview.lastRun.noDiff'))).toBeTruthy();
    expect(screen.queryByText(t('codeReview.lastRun.truncated'))).toBeNull();
  });
});
