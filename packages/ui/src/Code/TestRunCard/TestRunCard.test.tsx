import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TestRunPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { TestRunCard } from './TestRunCard.tsx';

afterEach(cleanup);

const COMMAND = 'pnpm test';

const failed: TestRunPart = {
  type: 'test_run',
  id: 'test-1',
  runId: 'run-1',
  command: COMMAND,
  status: 'failed',
  summary: { total: 5, passed: 4, failed: 1, skipped: 0, durationMs: 1210 },
  failures: [{ fullName: 'math › add › adds', message: 'expected -1 to be 3', path: 'src/math.test.ts', line: 4 }],
};

const cardName = t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.test_run'), subject: COMMAND });
const statusOf = (card: HTMLElement): string | null =>
  card.querySelector('[data-ui="part-card-header"] [data-ui="status"]')?.textContent ?? null;

describe('TestRunCard', () => {
  it('shows the run’s status and its failures, and opens a failure’s location', async () => {
    const onOpenLocation = vi.fn();
    render(<TestRunCard part={failed} onOpenLocation={onOpenLocation} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(statusOf(card)).toBe(t('ui.code.parts.testRun.status.failed'));
    const results = within(card).getByRole('region', { name: t('ui.code.parts.testRun.failures') });
    expect(within(results).getByText('math › add › adds')).toBeInTheDocument();
    expect(within(results).getByText('expected -1 to be 3')).toBeInTheDocument();
    await userEvent.setup().click(
      within(results).getByRole('button', {
        name: t('ui.code.tree.tests.location', { path: 'src/math.test.ts', line: '4' }),
      }),
    );
    expect(onOpenLocation).toHaveBeenCalledWith({ path: 'src/math.test.ts', line: 4 });
  });

  it('without an opener names the location as text, and has no actions of its own', () => {
    render(<TestRunCard part={failed} onAction={vi.fn()} />);
    expect(screen.getByText(t('ui.code.tree.tests.location', { path: 'src/math.test.ts', line: '4' }))).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says a passing run passed', () => {
    render(
      <TestRunCard
        part={{ ...failed, status: 'passed', failures: [], summary: { ...failed.summary, passed: 5, failed: 0 } }}
      />,
    );
    expect(statusOf(screen.getByRole('group', { name: cardName }))).toBe(t('ui.code.parts.testRun.status.passed'));
  });

  it('while running without a failure yet shows only the summary line', () => {
    render(<TestRunCard part={{ ...failed, status: 'running', failures: [] }} />);
    expect(screen.queryByRole('region', { name: t('ui.code.parts.testRun.failures') })).toBeNull();
    expect(screen.queryByText(t('ui.code.tree.tests.noFailures'))).toBeNull();
    expect(screen.getByRole('group', { name: cardName }).querySelector('[data-ui="test-summary-line"]')).not.toBeNull();
  });
});
