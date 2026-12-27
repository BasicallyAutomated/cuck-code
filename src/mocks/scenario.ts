/**
 * Dev/e2e mock scenario grammar (compiled out of production builds — only parsed when
 * `__DEV_SURFACES__` is true). Examples:
 *   ?mock=empty                                  every endpoint returns its `empty` variant
 *   ?mock=loading                                every query stays pending forever
 *   ?mock=listMessages:error@page3               the 3rd page fetched for a thread fails
 *   ?mock=sendMessage:errorMidStream,getSettings:errorOnce
 *   ?mock=getSession:member                      the mock acts as its member, who is not an admin (accounts phase 5)
 * Unknown tokens are ignored (and warned about in dev).
 */
import { ENDPOINT_IDS, type EndpointId } from '../api/contract/index.ts';

export const GLOBAL_STATES = ['populated', 'empty', 'error', 'loading'] as const;
export type GlobalState = (typeof GLOBAL_STATES)[number];

export const ENDPOINT_VARIANTS = [
  'populated',
  'empty',
  'error',
  'loading',
  'slow',
  'errorOnce',
  'success',
  'errorBeforeStart',
  'errorMidStream',
  /**
   * `getSession:member` (accounts phase 5): the mock acts as its member, signed in and not one of this app's admins,
   * with one machine assigned to them (src/mocks/auth.mock.ts › MEMBER_SESSION). Anywhere else it serves like
   * `populated`.
   */
  'member',
] as const;
export type EndpointVariant = (typeof ENDPOINT_VARIANTS)[number];

export interface EndpointScenario {
  readonly variant: EndpointVariant;
  /** For paged endpoints: apply only to the Nth page fetched in a session (1-based). */
  readonly page?: number;
}

export interface MockScenario {
  readonly global: GlobalState | null;
  readonly endpoints: Readonly<Partial<Record<EndpointId, EndpointScenario>>>;
}

export const DEFAULT_SCENARIO: MockScenario = { global: null, endpoints: {} };

export interface ParseResult {
  readonly scenario: MockScenario;
  readonly ignored: readonly string[];
}

const isGlobalState = (token: string): token is GlobalState => (GLOBAL_STATES as readonly string[]).includes(token);
const isEndpointId = (token: string): token is EndpointId => (ENDPOINT_IDS as readonly string[]).includes(token);
const isVariant = (token: string): token is EndpointVariant => (ENDPOINT_VARIANTS as readonly string[]).includes(token);

export function parseMockScenario(param: string | null | undefined): ParseResult {
  if (!param) return { scenario: DEFAULT_SCENARIO, ignored: [] };
  let global: GlobalState | null = null;
  const endpoints: Partial<Record<EndpointId, EndpointScenario>> = {};
  const ignored: string[] = [];
  for (const raw of param.split(',')) {
    const token = raw.trim();
    if (!token) continue;
    if (isGlobalState(token)) {
      global = token;
      continue;
    }
    const match = /^([A-Za-z]+):([A-Za-z]+)(?:@page([1-9]\d*))?$/.exec(token);
    const [, endpoint, variant, page] = match ?? [];
    if (endpoint && variant && isEndpointId(endpoint) && isVariant(variant)) {
      endpoints[endpoint] = page ? { variant, page: Number(page) } : { variant };
    } else {
      ignored.push(token);
    }
  }
  return { scenario: { global, endpoints }, ignored };
}

/** Serialize back to the URL grammar (used by the dev toolbar and e2e helpers). */
export function formatMockScenario(scenario: MockScenario): string {
  const parts: string[] = [];
  if (scenario.global) parts.push(scenario.global);
  for (const [endpoint, value] of Object.entries(scenario.endpoints)) {
    parts.push(`${endpoint}:${value.variant}${value.page !== undefined ? `@page${String(value.page)}` : ''}`);
  }
  return parts.join(',');
}
