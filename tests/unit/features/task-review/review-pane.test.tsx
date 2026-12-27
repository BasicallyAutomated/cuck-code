/**
 * The review view's pane (A2b.10) against the in-process mock backend: a task's branch with its state, commits (the
 * agent's marked), its files as a list and the picked one's diff, a rename with no lines to show, and the optional
 * push: offered only once a remote and a secret NAME are given, sent with exactly those, answered with git's
 * scrubbed output, and a refusal shown as an error.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { CodeTaskReview } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { TaskReviewPane } from '../../../../src/features/code/views/review/ReviewView.tsx';
import { createTaskReviewMocks } from '../../../../src/mocks/task-review.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderPane(review: CodeTaskReview, mode: 'populated' | 'error' = 'populated') {
  const apiHandle = createInProcessApiClient({
    scenario: { global: mode, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <TaskReviewPane review={review} />
    </TestProviders>,
  );
}

const REVIEW = createTaskReviewMocks().getCodeTaskReview.populated;

describe('the task review pane', () => {
  it('shows the branch, its commits, its files and one file’s diff', async () => {
    renderPane(REVIEW);
    expect(screen.getByRole('heading', { name: REVIEW.title })).toBeTruthy();
    expect(screen.getByText(t('code.review.branch', { branch: REVIEW.branch, base: 'main' }))).toBeTruthy();
    const commits = within(screen.getByRole('region', { name: t('code.review.commits') }));
    expect(commits.getByText('test(parser): the empty input')).toBeTruthy();
    expect(commits.getAllByText(new RegExp(t('code.review.byAgent'))).length).toBe(1);
    const diff = document.querySelector('[data-ui="review-diff"]');
    expect(diff?.textContent).toContain('if (tokens.length === 0) return [];');
    const rows = document.querySelectorAll<HTMLElement>('[data-ui="changes-list-row"]');
    expect(rows).toHaveLength(3);
    const renamed = rows[2];
    if (renamed === undefined) throw new Error('no third row');
    await userEvent.click(renamed);
    await waitFor(() => {
      expect(document.querySelector('[data-ui="review-diff"]')?.textContent).toContain(t('code.review.noPatch'));
    });
  });

  it('pushes only with an explicit remote and a secret name, and shows git’s scrubbed answer', async () => {
    renderPane(REVIEW);
    await userEvent.click(screen.getByRole('button', { name: t('code.review.push.title') }));
    const push = screen.getByRole('button', { name: t('code.review.push.submit') });
    expect(push).toHaveProperty('disabled', true);
    await userEvent.type(screen.getByLabelText(t('code.review.push.remote')), 'https://git.example/team/app.git');
    expect(push).toHaveProperty('disabled', true);
    await userEvent.type(screen.getByLabelText(t('code.review.push.secret')), 'PUSH_TOKEN');
    expect(push).toHaveProperty('disabled', false);
    await userEvent.click(push);
    const done = t('code.review.push.done', { branch: REVIEW.branch, remote: 'https://git.example/team/app.git' });
    await waitFor(() => {
      const box = document.querySelector('[data-ui="review-push"]');
      expect(box?.textContent ?? '').toContain(done);
    });
  });

  it('shows a refused push as an error', async () => {
    renderPane(REVIEW, 'error');
    await userEvent.click(screen.getByRole('button', { name: t('code.review.push.title') }));
    await userEvent.type(screen.getByLabelText(t('code.review.push.remote')), 'https://elsewhere.example/x.git');
    await userEvent.type(screen.getByLabelText(t('code.review.push.secret')), 'PUSH_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: t('code.review.push.submit') }));
    await waitFor(() => {
      expect(document.querySelector('[data-ui="review-push"] [role="alert"]')).not.toBeNull();
    });
  });
});
