/**
 * The center's filters, grouping and bulk rule, as plain functions over the loaded requests (tested in
 * tests/unit/features/approvals/model.test.ts). The server filters what it must (waiting or history, assigned to me or
 * anyone); the rest narrows the loaded page here, so the filter menus offer only values that are there.
 */
import { isLowRisk, type ApprovalRequest } from '../../api/contract/index.ts';

export type AgeFilter = 'any' | 'hour' | 'day' | 'week';
export const AGE_FILTERS = ['any', 'hour', 'day', 'week'] as const satisfies readonly AgeFilter[];
const AGE_MS: Readonly<Record<AgeFilter, number>> = {
  any: Number.POSITIVE_INFINITY,
  hour: 60 * 60_000,
  day: 24 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
};

/** `''` = any. */
export interface CenterFilters {
  readonly source: string;
  readonly requester: string;
  readonly tool: string;
  readonly risk: string;
  readonly age: AgeFilter;
}

export const NO_FILTERS: CenterFilters = { source: '', requester: '', tool: '', risk: '', age: 'any' };

export const isFiltered = (filters: CenterFilters): boolean =>
  filters.source !== '' ||
  filters.requester !== '' ||
  filters.tool !== '' ||
  filters.risk !== '' ||
  filters.age !== 'any';

export function applyFilters(
  requests: readonly ApprovalRequest[],
  filters: CenterFilters,
  now: number,
): ApprovalRequest[] {
  const oldest = now - AGE_MS[filters.age];
  return requests.filter(
    (request) =>
      (filters.source === '' || request.source === filters.source) &&
      (filters.requester === '' || request.requester.id === filters.requester) &&
      (filters.tool === '' || request.tool === filters.tool) &&
      (filters.risk === '' || request.risk === filters.risk) &&
      (filters.age === 'any' || Date.parse(request.createdAt) >= oldest),
  );
}

export interface FilterChoices {
  readonly sources: readonly string[];
  readonly requesters: readonly { readonly id: string; readonly name: string }[];
  readonly tools: readonly string[];
  readonly risks: readonly string[];
}

const RISK_ORDER = ['low', 'medium', 'high', 'critical'];
const riskRank = (risk: string): number => {
  const at = RISK_ORDER.indexOf(risk);
  return at === -1 ? RISK_ORDER.length : at;
};

/** The values the filter menus offer: those of the loaded requests, sorted (risks by level). */
export function filterChoices(requests: readonly ApprovalRequest[]): FilterChoices {
  const sources = new Set<string>();
  const requesters = new Map<string, string>();
  const tools = new Set<string>();
  const risks = new Set<string>();
  for (const request of requests) {
    sources.add(request.source);
    requesters.set(request.requester.id, request.requester.name);
    tools.add(request.tool);
    risks.add(request.risk);
  }
  const byText = (a: string, b: string) => a.localeCompare(b);
  return {
    sources: [...sources].sort(byText),
    requesters: [...requesters].map(([id, name]) => ({ id, name })).sort((a, b) => byText(a.name, b.name)),
    tools: [...tools].sort(byText),
    risks: [...risks].sort((a, b) => riskRank(a) - riskRank(b) || byText(a, b)),
  };
}

export interface RunGroup {
  /** The run's id; null: requests that are not part of a run. */
  readonly id: string | null;
  readonly title: string | null;
  readonly requests: readonly ApprovalRequest[];
}

/** The requests by run, in the order each run first appears; those outside any run last. */
export function groupByRun(requests: readonly ApprovalRequest[]): RunGroup[] {
  const groups = new Map<string, { title: string; requests: ApprovalRequest[] }>();
  const loose: ApprovalRequest[] = [];
  for (const request of requests) {
    if (request.run === null) {
      loose.push(request);
      continue;
    }
    const group = groups.get(request.run.id) ?? { title: request.run.title, requests: [] };
    group.requests.push(request);
    groups.set(request.run.id, group);
  }
  const out: RunGroup[] = [...groups].map(([id, group]) => ({ id, title: group.title, requests: group.requests }));
  if (loose.length > 0) out.push({ id: null, title: null, requests: loose });
  return out;
}

/** What one bulk Approve may cover: pending, low-risk requests (medium and higher are always decided one by one). */
export const bulkApprovable = (requests: readonly ApprovalRequest[]): ApprovalRequest[] =>
  requests.filter((request) => request.status === 'pending' && isLowRisk(request.risk));

/** The list's order as the keys walk it (grouped: group by group). */
export const walkOrder = (requests: readonly ApprovalRequest[], grouped: boolean): ApprovalRequest[] =>
  grouped ? groupByRun(requests).flatMap((group) => group.requests) : [...requests];
