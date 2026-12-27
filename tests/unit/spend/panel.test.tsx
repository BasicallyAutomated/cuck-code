/**
 * The Spending tab against the in-process MockBackend (src/mocks/spend.mock.ts, the engine's fold): its totals
 * (billed apart from the subscription equivalent, unpriced calls counted instead of $0), every chart and its table
 * with the same figures, the cost/tokens switch, the URL state through a reload and Back, the drill-down (All ›
 * project › session › calls) combined with a system filter, the group CSV, and storage that throws.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatValue } from '@cuckcode/ui';
import type { SpendGroupBy, SpendReport, SpendReportQuery } from '../../../src/api/contract/index.ts';
import { parseDelimited } from '../../../src/lib/sheets/csv.ts';
import { MOCK_EPOCH_MS } from '../../../src/mocks/chat.mock.ts';
import { SPEND_MOCK_LABELS, spendMockReport } from '../../../src/mocks/spend.mock.ts';
import { costOf, groupRows } from '../../../src/app/spend/chart-data.ts';
import { formatMoney, formatTokens, groupLabel } from '../../../src/app/spend/labels.ts';
import { resolvePeriod, viewerTimeZone, type SpendPeriod } from '../../../src/app/spend/period.ts';
import { disposeSpendHandles, renderSpend } from './harness.tsx';

afterEach(() => {
  cleanup();
  disposeSpendHandles();
  vi.restoreAllMocks();
});

const query = (
  groupBy: SpendGroupBy,
  filters: Partial<SpendReportQuery> = {},
  period: SpendPeriod = '7d',
): SpendReportQuery => {
  const resolved = resolvePeriod(period, MOCK_EPOCH_MS);
  return { from: resolved.from, to: resolved.to, tz: viewerTimeZone(), bucket: resolved.bucket, groupBy, ...filters };
};
const report = (
  groupBy: SpendGroupBy,
  filters: Partial<SpendReportQuery> = {},
  period: SpendPeriod = '7d',
): SpendReport => spendMockReport(query(groupBy, filters, period));

const tileOf = async (title: string): Promise<HTMLElement> => {
  const heading = await screen.findByRole('heading', { name: title, level: 3 });
  const tile = heading.closest<HTMLElement>('[data-ui="tile"]');
  if (tile === null) throw new Error(`no tile ${title}`);
  return tile;
};

/** The chart's figures from its visually hidden data table: label → formatted value. */
const chartFigures = (tile: HTMLElement): Map<string, string> => {
  const figures = new Map<string, string>();
  const table = tile.querySelector('table');
  for (const row of table?.querySelectorAll('tbody tr') ?? []) {
    const label = row.querySelector('th')?.textContent ?? '';
    figures.set(label, row.querySelector('td')?.textContent ?? '');
  }
  return figures;
};

describe('totals', () => {
  it('billed cost and the subscription equivalent apart, unpriced calls counted, never $0', async () => {
    renderSpend();
    const expected = report('system').totals;
    const billed = await tileOf('Billed cost');
    expect(expected.costUsd).not.toBeNull();
    expect(within(billed).getByText(formatMoney(expected.costUsd ?? 0))).toBeInTheDocument();
    expect(expected.unpricedCalls).toBeGreaterThan(0);
    expect(
      within(billed).getByText(new RegExp(`${String(expected.unpricedCalls)} calls had no price`)),
    ).toBeInTheDocument();
    const equivalent = await tileOf('Subscription equivalent');
    expect(within(equivalent).getByText(formatMoney(expected.equivalentUsd ?? 0))).toBeInTheDocument();
    expect(within(equivalent).getByText(/not billed/)).toBeInTheDocument();
    // The two figures differ: the equivalent is not inside the billed cost.
    expect(formatMoney(expected.costUsd ?? 0)).not.toBe(
      formatMoney((expected.costUsd ?? 0) + (expected.equivalentUsd ?? 0)),
    );
  });

  it('an unpriced-only model shows "No price" in its table row, not $0', async () => {
    renderSpend({ url: '/spend?show=table' });
    const tile = await tileOf('By model');
    const row = (await within(tile).findByRole('button', { name: 'fireworks/glm-5p3' })).closest('tr');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('No price')).toBeInTheDocument();
    expect(within(row as HTMLElement).queryByText('$0.00')).toBeNull();
  });

  it('an unpriced-only model’s bar is named "no price" in cost, not read as $0', async () => {
    renderSpend();
    const figures = chartFigures(await tileOf('By model'));
    expect(figures.has('fireworks/glm-5p3 (no price)')).toBe(true);
    expect(figures.has('fireworks/glm-5p3')).toBe(false);
  });
});

describe('charts and their tables', () => {
  const cases: readonly { readonly title: string; readonly groupBy: SpendGroupBy }[] = [
    { title: 'By system', groupBy: 'system' },
    { title: 'By project', groupBy: 'project' },
    { title: 'By model', groupBy: 'model' },
    { title: 'By AI account', groupBy: 'account' },
  ];

  it('every chart draws the report’s figures, and its table the same rows', async () => {
    const view = renderSpend();
    for (const { title, groupBy } of cases) {
      const filters = groupBy === 'project' ? {} : {};
      const rows = groupRows(report(groupBy, filters).groups, (g) => groupLabel(groupBy, g), 'cost');
      const figures = chartFigures(await tileOf(title));
      for (const row of rows) {
        const label =
          row.cost === null
            ? `${row.label} (no price)`
            : row.equivalent
              ? `${row.label} (equivalent, not billed)`
              : row.label;
        expect(figures.get(label), `${title}: ${label}`).toBe(
          formatValue(row.cost ?? 0, { kind: 'currency', currency: 'USD' }),
        );
      }
    }
    expect(await tileOf('By day, by system')).toBeInTheDocument();

    await userEvent.click(
      within(screen.getByRole('group', { name: 'Show as' })).getByRole('button', { name: 'Tables' }),
    );
    expect(view.search().get('show')).toBe('table');
    for (const { title, groupBy } of cases) {
      const tile = await tileOf(title);
      const rows = groupRows(report(groupBy).groups, (g) => groupLabel(groupBy, g), 'cost');
      const bodyRows = within(tile).getAllByRole('row').slice(1);
      expect(bodyRows, title).toHaveLength(rows.length);
      for (const row of rows) {
        const cell = within(tile).getByRole('button', { name: row.label }).closest('tr') as HTMLElement;
        expect(within(cell).getByText(row.cost === null ? 'No price' : formatMoney(row.cost))).toBeInTheDocument();
      }
    }
    // The time table: one row per day of the period.
    const time = await tileOf('By day, by system');
    expect(within(time).getAllByRole('row').slice(1)).toHaveLength(7);
  });

  it('the cost/tokens switch changes every chart', async () => {
    const view = renderSpend();
    const titles = ['By day, by system', 'By system', 'By project', 'By model', 'By AI account'];
    for (const title of titles) expect([...chartFigures(await tileOf(title)).values()].join(' '), title).toMatch(/\$/);
    await userEvent.click(within(screen.getByRole('group', { name: 'Count' })).getByRole('button', { name: 'Tokens' }));
    expect(view.search().get('metric')).toBe('tokens');
    await waitFor(async () => {
      for (const title of titles)
        expect([...chartFigures(await tileOf(title)).values()].join(' '), title).not.toMatch(/\$/);
    });
    const coding = report('system').groups.find((group) => group.key === 'coding-agent');
    const figures = chartFigures(await tileOf('By system'));
    expect(figures.get('Coding agent')).toBe(
      formatValue((coding?.totals.tokensIn ?? 0) + (coding?.totals.tokensOut ?? 0), { kind: 'compact' }),
    );
  });
});

describe('the URL', () => {
  it('a reload and Back restore the period, filters, metric and view', async () => {
    const url = '/spend?period=30d&project=cc-project-web&system=auto-reviewer&metric=tokens&show=table';
    renderSpend({ url });
    expect(await screen.findByRole('combobox', { name: 'Period' })).toHaveValue('30d');
    expect(
      within(screen.getByRole('group', { name: 'Count' })).getByRole('button', { name: 'Tokens' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(screen.getByRole('group', { name: 'Show as' })).getByRole('button', { name: 'Tables' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('System: Auto reviewer')).toBeInTheDocument();
    expect(await tileOf('Sessions of Website')).toBeInTheDocument();
    cleanup();
    disposeSpendHandles();

    // A reload of the same address shows the same view.
    const again = renderSpend({ url });
    expect(await tileOf('Sessions of Website')).toBeInTheDocument();
    expect(
      within(screen.getByRole('group', { name: 'Count' })).getByRole('button', { name: 'Tokens' }),
    ).toHaveAttribute('aria-pressed', 'true');
    // A drill adds a history entry; Back undoes it.
    await userEvent.click(
      await within(await tileOf('Sessions of Website')).findByRole('button', { name: 'Checkout page' }),
    );
    expect(again.search().get('session')).toBe('cc-session-web-1');
    await act(async () => {
      await again.router.navigate(-1);
    });
    expect(again.search().get('session')).toBeNull();
    expect(again.search().get('project')).toBe('cc-project-web');
    expect(again.search().get('period')).toBe('30d');
  });
});

describe('drill-down', () => {
  it('All › project › session › calls, combined with a system filter', async () => {
    const view = renderSpend();
    const projects = await tileOf('By project');
    await userEvent.click(within(projects).getByRole('button', { name: SPEND_MOCK_LABELS['cc-project-web'] ?? '' }));
    expect(view.search().get('project')).toBe('cc-project-web');
    const trail = screen.getByRole('navigation', { name: 'Where you are in the spending' });
    expect(within(trail).getByText('Website')).toBeInTheDocument();

    const sessions = await tileOf('Sessions of Website');
    await userEvent.click(within(sessions).getByRole('button', { name: 'Checkout page' }));
    expect(view.search().get('session')).toBe('cc-session-web-1');
    expect(within(trail).getByText('Checkout page')).toBeInTheDocument();

    const systems = await tileOf('By system');
    await userEvent.click(within(systems).getByRole('button', { name: 'Coding agent' }));
    expect(view.search().get('system')).toBe('coding-agent');
    expect(screen.getByText('System: Coding agent')).toBeInTheDocument();

    // Every report and the calls carry all three filters.
    await waitFor(async () => {
      const log = await view.apiHandle.requestLog();
      const reports = log
        .filter((entry) => entry.endpoint === 'getSpendReport')
        .map((entry) => JSON.stringify(entry.params));
      expect(
        reports.some((p) => p.includes('"system":"coding-agent"') && p.includes('"session":"cc-session-web-1"')),
      ).toBe(true);
      const calls = log
        .filter((entry) => entry.endpoint === 'listAiLedger')
        .map((entry) => JSON.stringify(entry.params));
      expect(
        calls.some(
          (p) =>
            p.includes('"sessionId":"cc-session-web-1"') &&
            p.includes('"projectId":"cc-project-web"') &&
            p.includes('"system":"coding-agent"'),
        ),
      ).toBe(true);
    });
    expect(await screen.findByRole('heading', { name: 'Calls in this view', level: 3 })).toBeInTheDocument();

    // The trail's "All spending" goes back up, keeping the system filter.
    await userEvent.click(within(trail).getByRole('link', { name: 'All spending' }));
    expect(view.search().get('project')).toBeNull();
    expect(view.search().get('session')).toBeNull();
    expect(view.search().get('system')).toBe('coding-agent');
  });
});

describe('CSV', () => {
  it('a group table’s CSV is the rows the table shows', async () => {
    const view = renderSpend({ url: '/spend?show=table' });
    const tile = await tileOf('By system');
    await userEvent.click(within(tile).getByRole('button', { name: 'Download By system as CSV' }));
    expect(view.saveFile).toHaveBeenCalledTimes(1);
    const file = view.saveFile.mock.calls[0]?.[0];
    expect(file?.name).toBe('spending-by-system.csv');
    const data = file?.data;
    expect(typeof data).toBe('string');
    const parsed = parseDelimited(typeof data === 'string' ? data : '', ',');
    const rows = groupRows(report('system').groups, (g) => groupLabel('system', g), 'cost');
    expect(parsed[0]).toEqual(['Name', 'Calls', 'Cost', 'Billed', 'Tokens', 'Unpriced calls', 'Unpriced tokens']);
    expect(parsed.slice(1).map((row) => row[0])).toEqual(rows.map((row) => row.label));
    const claude = parsed.find((row) => row[0] === 'Claude Code');
    const claudeRow = rows.find((row) => row.label === 'Claude Code');
    expect(claude?.[3]).toBe('no');
    expect(claude?.[2]).toBe(String(claudeRow?.cost));
    expect(
      costOf(report('system').groups.find((g) => g.key === 'claude-code')?.totals ?? report('system').totals, 'yes'),
    ).toBeNull();
  });

  it('the calls CSV comes from the server export with the view’s filters', async () => {
    const view = renderSpend({ url: '/spend?project=cc-project-web' });
    await userEvent.click(await screen.findByRole('button', { name: 'Download the calls as CSV' }));
    await waitFor(() => {
      expect(view.saveFile).toHaveBeenCalledTimes(1);
    });
    expect(view.saveFile.mock.calls[0]?.[0]?.name).toBe('ai-calls.csv');
    const log = await view.apiHandle.requestLog();
    const exported = log.find((entry) => entry.endpoint === 'exportAiLedger');
    expect(JSON.stringify(exported?.params)).toContain('"projectId":"cc-project-web"');
  });
});

describe('states', () => {
  it('empty: the period’s empty state; error: the error with retry', async () => {
    renderSpend({ state: 'empty' });
    expect(await screen.findByText('Nothing was spent in this period')).toBeInTheDocument();
    cleanup();
    disposeSpendHandles();
    renderSpend({ state: 'error' });
    const region = await screen.findByRole('region', { name: 'AI spending' });
    expect(await within(region).findByRole('alert')).toHaveTextContent('Couldn’t load the spending report');
  });

  it('storage that throws still renders, on the default period', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderSpend();
    expect(await screen.findByRole('combobox', { name: 'Period' })).toHaveValue('7d');
    expect(await tileOf('Billed cost')).toBeInTheDocument();
  });

  it('the chosen period is remembered on this device', async () => {
    renderSpend();
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Period' }), '30d');
    cleanup();
    disposeSpendHandles();
    renderSpend();
    expect(await screen.findByRole('combobox', { name: 'Period' })).toHaveValue('30d');
    expect(formatTokens(1)).toBe('1');
  });
});
