/**
 * URL builder for dev/e2e mock scenarios: route paths come from src/app/route-paths.ts and the `?mock=`
 * value from the app's own formatter, so a renamed route or a grammar change cannot drift from tests.
 */
import { paths, type RouteId } from '../../src/app/route-paths.ts';
import type { EndpointId } from '../../src/api/contract/index.ts';
import {
  DEFAULT_SCENARIO,
  formatMockScenario,
  type EndpointScenario,
  type GlobalState,
  type MockScenario,
} from '../../src/mocks/scenario.ts';

/** Where to navigate: a registered route, an open conversation, or the bare origin ('/' redirects). */
export type RouteTarget = RouteId | 'root' | { readonly conversationId: string };

/** A global state shorthand (`'empty'`), a partial scenario, or nothing (default scenario). */
export type ScenarioInput = GlobalState | Partial<MockScenario> | null | undefined;

export const MOCK_PARAM = 'mock';

export function toScenario(input: ScenarioInput): MockScenario {
  if (!input) return DEFAULT_SCENARIO;
  if (typeof input === 'string') return { global: input, endpoints: {} };
  return { global: input.global ?? null, endpoints: input.endpoints ?? {} };
}

/** One endpoint override, e.g. `endpoint('listMessages', 'error', 3)` → `listMessages:error@page3`. */
export function endpoint(id: EndpointId, variant: EndpointScenario['variant'], page?: number): Partial<MockScenario> {
  const scenario: EndpointScenario = page === undefined ? { variant } : { variant, page };
  return { endpoints: { [id]: scenario } };
}

export function routePath(target: RouteTarget): string {
  if (target === 'root') return '/';
  if (typeof target === 'string') return paths.route(target);
  return paths.conversation(target.conversationId);
}

/** The grammar's separators `:` `,` `@` are legal in a query string: keep them readable in traces. */
function encodeReadable(value: string): string {
  return encodeURIComponent(value).replace(/%3A/g, ':').replace(/%2C/g, ',').replace(/%40/g, '@');
}

/** Relative URL (resolved against the Playwright `baseURL`). */
export function scenarioUrl(
  target: RouteTarget,
  input?: ScenarioInput,
  extraParams: Readonly<Record<string, string>> = {},
): string {
  const params: string[] = [];
  const mock = formatMockScenario(toScenario(input));
  if (mock) params.push(`${MOCK_PARAM}=${encodeReadable(mock)}`);
  for (const [key, value] of Object.entries(extraParams)) {
    params.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  const path = routePath(target);
  return params.length > 0 ? `${path}?${params.join('&')}` : path;
}
