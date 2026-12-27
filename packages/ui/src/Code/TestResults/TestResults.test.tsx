import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { TestFailureSummary, TestSuite, TestSummary } from '../../types.ts';
import { TestResults } from './TestResults.tsx';
import { TestSummaryLine } from './TestSummaryLine.tsx';

afterEach(cleanup);

const label = t('gallery.codingFiles.testResults.label');
const SUMMARY: TestSummary = { total: 4, passed: 2, failed: 1, skipped: 1, durationMs: 1500 };

const SUITES: readonly TestSuite[] = [
  {
    name: 'math',
    file: 'test/math.test.ts',
    cases: [
      {
        name: 'adds',
        fullName: 'math › adds',
        status: 'failed',
        durationMs: 3,
        failure: { message: 'expected 5, received -1\n  at add', location: { path: 'test/math.test.ts', line: 7 } },
      },
      { name: 'subtracts', fullName: 'math › subtracts', status: 'passed', durationMs: 1 },
    ],
  },
  {
    name: 'format',
    cases: [
      { name: 'seconds', fullName: 'format › seconds', status: 'passed', durationMs: 0 },
      { name: 'hours', fullName: 'format › hours', status: 'skipped', durationMs: 0 },
    ],
  },
];

const FAILURES: readonly TestFailureSummary[] = [
  { fullName: 'math › adds', message: 'expected 5, received -1', path: 'test/math.test.ts', line: 7 },
  { fullName: 'format › hours', message: 'timed out', path: null, line: null },
];

describe('TestSummaryLine', () => {
  it('says the status, then passed, failed and skipped counts and the time', () => {
    render(<TestSummaryLine status="failed" summary={SUMMARY} />);
    const list = screen.getByRole('list', { name: t('ui.code.tree.tests.summary') });
    expect(list).toHaveTextContent(t('ui.code.tree.tests.status.failed'));
    expect(list).toHaveTextContent(t('ui.code.tree.tests.passed', { count: '2' }));
    expect(list).toHaveTextContent(t('ui.code.tree.tests.failed', { count: '1' }));
    expect(list).toHaveTextContent(t('ui.code.tree.tests.skipped', { count: '1' }));
  });

  it('leaves out zero failures and skips, and the time while running', () => {
    render(
      <TestSummaryLine status="running" summary={{ total: 3, passed: 3, failed: 0, skipped: 0, durationMs: 0 }} />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('TestResults with suites', () => {
  function Harness({ onOpenLocation = vi.fn() }: { readonly onOpenLocation?: () => void }) {
    return (
      <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 30 }}>
        <TestResults label={label} status="failed" summary={SUMMARY} suites={SUITES} onOpenLocation={onOpenLocation} />
      </VirtuosoMockContext.Provider>
    );
  }

  it('opens suites and failed cases, with each case’s status in words and its failure under it', () => {
    render(<Harness />);
    const rows = screen.getAllByRole('treeitem');
    expect(rows.map((row) => row.getAttribute('aria-level'))).toEqual(['1', '2', '3', '2', '1', '2', '2']);
    expect(rows[1]).toHaveTextContent(t('ui.code.tree.tests.caseStatus.failed'));
    expect(rows[1]).toHaveAttribute('aria-expanded', 'true');
    expect(rows[2]).toHaveTextContent('expected 5, received -1');
    expect(rows[2]).not.toHaveTextContent('at add');
    expect(rows[2]).toHaveTextContent(t('ui.code.tree.tests.location', { path: 'test/math.test.ts', line: '7' }));
    expect(rows[6]).toHaveTextContent(t('ui.code.tree.tests.caseStatus.skipped'));
  });

  it('opens a failure’s location with Enter, and toggles a suite', async () => {
    const user = userEvent.setup();
    const onOpenLocation = vi.fn();
    render(<Harness onOpenLocation={onOpenLocation} />);
    const failure = screen.getAllByRole('treeitem')[2];
    if (failure === undefined) throw new Error('no failure row');
    act(() => {
      failure.focus();
    });
    await user.keyboard('{Enter}');
    expect(onOpenLocation).toHaveBeenCalledWith({ path: 'test/math.test.ts', line: 7 });
    await user.keyboard('{Home}{Enter}');
    expect(screen.getAllByRole('treeitem')[0]).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('TestResults with failures only', () => {
  it('lists each failure with its message, and a button to its location when it has one', async () => {
    const user = userEvent.setup();
    const onOpenLocation = vi.fn();
    render(
      <TestResults
        label={label}
        status="failed"
        summary={SUMMARY}
        failures={FAILURES}
        onOpenLocation={onOpenLocation}
      />,
    );
    expect(screen.getByRole('region', { name: label })).toBeInTheDocument();
    expect(screen.getByText('math › adds')).toBeInTheDocument();
    expect(screen.getByText('timed out')).toBeInTheDocument();
    const where = t('ui.code.tree.tests.location', { path: 'test/math.test.ts', line: '7' });
    await user.click(screen.getByRole('button', { name: where }));
    expect(onOpenLocation).toHaveBeenCalledWith({ path: 'test/math.test.ts', line: 7 });
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('shows the location as text without an opener, and says when nothing failed', () => {
    const { rerender } = render(<TestResults label={label} status="failed" summary={SUMMARY} failures={FAILURES} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<TestResults label={label} status="passed" summary={SUMMARY} failures={[]} />);
    expect(screen.getByText(t('ui.code.tree.tests.noFailures'))).toBeInTheDocument();
  });
});
