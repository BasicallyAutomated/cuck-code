/**
 * Every HTTP request the app makes for an MCP server's sign-in (D10: discovery, client registration, the token
 * endpoint), under the same rules as the app's other outbound calls:
 *
 *  - through `safeFetch` (server/core/net/safe-fetch.ts): no redirects followed, DNS resolved once and pinned to the
 *    checked address, time and size capped;
 *  - the MCP server's OWN host (the entry's URL, typed by whoever may write the entry, and reached directly by the
 *    bridge in local mode) may be http or a private address, as the entry itself may be; ANY other host (an
 *    authorization server its metadata names) must be https on a public address, so metadata cannot point the app at
 *    the LAN or the cloud metadata service;
 *  - the organisation's blocks (governance, `web-page` by host) refuse a host before anything is sent;
 *  - every request is written on the data trail (surface `mcp-bridge`, destination `mcp-connector`), the HOST only:
 *    never a URL, a query, a body or a token.
 */
import type { AppServices } from '../../core/module.ts';
import { safeFetch, SafeFetchError, type Resolve, type SafeFetchResult } from '../../core/net/safe-fetch.ts';
import { blockRefusal } from '../governance/rules.ts';
import { governancePresent, loadBlocks, recordTrail } from '../governance/store.ts';

export interface OAuthRequest {
  readonly method: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** What the request is for, in the trail's detail (`oauth discovery`, `oauth token`…). */
  readonly purpose: string;
}

export type OAuthFetch = (url: string, request: OAuthRequest) => Promise<SafeFetchResult>;

/** Why an OAuth request was not sent or failed, in words fit for the person (never a token or a body). */
export class OAuthHttpError extends Error {
  /** The app's own rules refused the request (a block, a private address): not a miss to try past. */
  readonly refused: boolean;

  constructor(message: string, refused = false) {
    super(message);
    this.name = 'OAuthHttpError';
    this.refused = refused;
  }
}

export interface OAuthFetchScope {
  readonly orgId: string | null;
  readonly userId: string | null;
  /** The entry's own address (its host may be http or private). */
  readonly entryUrl: string;
  /** Proofs only: the resolver (DNS) the client uses. */
  readonly resolve?: Resolve;
}

const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').toLowerCase();

export function oauthFetchFor(services: AppServices, scope: OAuthFetchScope): OAuthFetch {
  const entryHost = URL.canParse(scope.entryUrl) ? hostOf(new URL(scope.entryUrl)) : null;
  return async (value, request) => {
    if (!URL.canParse(value)) throw new OAuthHttpError('The sign-in server named an address that is not valid.');
    const url = new URL(value);
    const host = hostOf(url);
    const own = entryHost !== null && host === entryHost;
    const trail = async (outcome: 'sent' | 'failed' | 'blocked', detail: string) => {
      await recordTrail(services.db, [
        {
          orgId: scope.orgId,
          userId: scope.userId,
          projectId: null,
          surface: 'mcp-bridge',
          destinationKind: 'mcp-connector',
          destination: host,
          outcome,
          detail,
          at: services.now(),
        },
      ]).catch(() => 0);
    };
    if (await governancePresent(services.db)) {
      const refused = blockRefusal(await loadBlocks(services.db, { orgId: scope.orgId, projectId: null }), {
        kind: 'web-page',
        host,
      });
      if (refused !== null) {
        await trail('blocked', request.purpose);
        throw new OAuthHttpError(refused, true);
      }
    }
    try {
      const answer = await safeFetch(url.href, {
        method: request.method,
        headers: { accept: 'application/json', ...request.headers },
        ...(request.body === undefined ? {} : { body: request.body }),
        timeoutMs: 15_000,
        maxResponseBytes: 512 * 1024,
        allowHttp: own,
        allowPrivate: own,
        ...(scope.resolve === undefined ? {} : { resolve: scope.resolve }),
      });
      await trail(answer.status < 400 ? 'sent' : 'failed', `${request.purpose} (HTTP ${String(answer.status)})`);
      return answer;
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      await trail(error.code === 'blocked' ? 'blocked' : 'failed', request.purpose);
      const refused = error.code === 'blocked' || error.code === 'invalid_url';
      throw new OAuthHttpError(
        refused
          ? `${host}: the sign-in server is not one the app may call (it must be https on a public address).`
          : `${host}: ${error.message}`,
        refused,
      );
    }
  };
}

/** A JSON object answer, or null (not JSON, not an object, or not a success). */
export function jsonObject(answer: SafeFetchResult): Record<string, unknown> | null {
  if (answer.status < 200 || answer.status >= 300 || answer.truncated) return null;
  try {
    const value = JSON.parse(answer.body) as unknown;
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A header's value (the first of that name), or null. */
export function headerOf(answer: SafeFetchResult, name: string): string | null {
  return answer.headers.find((header) => header.name.toLowerCase() === name)?.value ?? null;
}
