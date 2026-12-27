/**
 * The approvals center's model: the filters, grouping by run, the bulk rule and the walk order (src/features/approvals/
 * filters.ts), the center's paths, and the manifest's plain-string resource names pinned to the contract's.
 */
import { describe, expect, it } from 'vitest';
import {
  APPROVAL_SUBJECT_KIND,
  APPROVALS_RESOURCE,
  approvalResource,
  type ApprovalRequest,
} from '../../../../src/api/contract/index.ts';
import {
  APPROVAL_RESOURCE_PREFIX,
  APPROVAL_SUBJECT,
  APPROVALS_RESOURCES,
  isApprovalsResource,
} from '../../../../src/app/approvals/queries.ts';
import {
  applyFilters,
  bulkApprovable,
  filterChoices,
  groupByRun,
  isFiltered,
  NO_FILTERS,
  walkOrder,
} from '../../../../src/features/approvals/filters.ts';
import { approvalPath, approvalsPath } from '../../../../src/features/approvals/params.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../src/mocks/approvals.mock.ts';

const NOW = APPROVAL_SAMPLE_NOW;
const sample = (id: string, minutesAgo: number, patch: Partial<ApprovalRequest> = {}): ApprovalRequest =>
  approvalSample(id, { createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(), ...patch });

const dana = sample('appr-dry-1', 5);
const sam = sample('appr-dry-2', 90);
const command = sample('appr-cmd-1', 60 * 30);
const calendar = sample('appr-cal-1', 60 * 24 * 3, { risk: 'low', run: null });
const all = [dana, sam, command, calendar];

describe('the center’s model', () => {
  it('names the same resources and subject as the contract', () => {
    expect(APPROVALS_RESOURCES).toBe(APPROVALS_RESOURCE);
    expect(approvalResource('x')).toBe(`${APPROVAL_RESOURCE_PREFIX}x`);
    expect(APPROVAL_SUBJECT).toBe(APPROVAL_SUBJECT_KIND);
    expect(isApprovalsResource(APPROVALS_RESOURCE)).toBe(true);
    expect(isApprovalsResource(approvalResource('a1'))).toBe(true);
    expect(isApprovalsResource('mail')).toBe(false);
  });

  it('builds the center’s paths', () => {
    expect(approvalsPath()).toBe('/approvals');
    expect(approvalsPath('history')).toBe('/approvals?view=history');
    expect(approvalPath('a1')).toBe('/approvals/a1');
    expect(approvalPath('a1', 'history')).toBe('/approvals/a1?view=history');
  });

  it('filters by source, requester, tool, risk and age', () => {
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(applyFilters(all, NO_FILTERS, NOW)).toEqual(all);
    expect(applyFilters(all, { ...NO_FILTERS, source: 'code' }, NOW)).toEqual([command]);
    expect(applyFilters(all, { ...NO_FILTERS, requester: dana.requester.id }, NOW)).toEqual([dana, sam]);
    expect(applyFilters(all, { ...NO_FILTERS, tool: 'calendar.create_event' }, NOW)).toEqual([calendar]);
    expect(applyFilters(all, { ...NO_FILTERS, risk: 'high' }, NOW)).toEqual([command]);
    expect(applyFilters(all, { ...NO_FILTERS, age: 'hour' }, NOW)).toEqual([dana]);
    expect(applyFilters(all, { ...NO_FILTERS, age: 'day' }, NOW)).toEqual([dana, sam]);
    expect(applyFilters(all, { ...NO_FILTERS, age: 'week' }, NOW)).toEqual(all);
    expect(isFiltered({ ...NO_FILTERS, age: 'day' })).toBe(true);
  });

  it('offers only the values that are there, risks by level', () => {
    const choices = filterChoices(all);
    expect(choices.tools).toEqual(['calendar.create_event', 'cmd.run', dana.tool].sort((a, b) => a.localeCompare(b)));
    expect(choices.risks).toEqual(['low', 'medium', 'high']);
    expect(choices.sources).toContain('code');
    expect(new Set(choices.requesters.map((requester) => requester.id))).toEqual(
      new Set(all.map((request) => request.requester.id)),
    );
  });

  it('groups by run, those outside a run last, and walks group by group', () => {
    const groups = groupByRun(all);
    expect(groups.map((group) => group.id)).toEqual([dana.run?.id, command.run?.id, null]);
    expect(groups[0]?.requests).toEqual([dana, sam]);
    expect(groups.at(-1)?.requests).toEqual([calendar]);
    expect(walkOrder([calendar, dana, command, sam], true)).toEqual([dana, sam, command, calendar]);
    expect(walkOrder(all, false)).toEqual(all);
  });

  it('bulk-approves only pending low-risk requests', () => {
    const decided = { ...calendar, id: 'decided', status: 'approved' as const };
    expect(bulkApprovable([dana, command, calendar, decided])).toEqual([calendar]);
  });
});
