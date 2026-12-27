/**
 * The service status (capability `lifecycle.statusChecks`): asked at start, every few minutes and when the window
 * regains focus, through `api.getServiceStatus` with this build's platform and version. A failed check counts as
 * "no news" — the app keeps working on what it knew (or as `ok`): a backend that does not serve the endpoint yet,
 * or a network blip, must never lock users out.
 *
 * Dev and e2e builds (`__DEV_SURFACES__`) take `?serviceStatus=maintenance|degraded|update-required` from the URL the
 * app was loaded with, for one page load: the screens can be seen and tested without a backend that says so.
 */
import { useQuery } from '@tanstack/react-query';
import { brand } from '#brand';
import type { ClientPlatform, ServiceState, ServiceStatus } from '../../../api/contract/index.ts';
import type { Platform } from '../../../platform/types.ts';
import { useServices } from '../../services.ts';
import { isBelowMinimum } from './version.ts';

export const SERVICE_STATUS_KEY = ['lifecycle', 'status'] as const;

/** How often the status is asked again while the app is open. */
export const STATUS_POLL_MS = 5 * 60_000;

/** The URL parameter of the dev/e2e override. */
export const SERVICE_STATUS_PARAM = 'serviceStatus';

/** What the shell does with the status. */
export type StatusVerdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'update-required'; readonly status: ServiceStatus }
  | { readonly kind: 'notice'; readonly state: Exclude<ServiceState, 'ok'>; readonly status: ServiceStatus };

const OK: StatusVerdict = { kind: 'ok' };

export function clientPlatform(platform: Pick<Platform, 'kind' | 'os'>): ClientPlatform {
  if (platform.kind === 'web') return 'web';
  if (platform.os === 'android' || platform.os === 'ios') return platform.os;
  return 'desktop';
}

/** Where the desktop app's installers are: the site's download page (`<brand homepage>/download`). */
export function downloadPageUrl(): string {
  return `${brand.app.homepage.replace(/\/+$/, '')}/download`;
}

/** The verdict for `status` as seen by a client at `version`. */
export function verdictOf(status: ServiceStatus | undefined, version: string): StatusVerdict {
  if (status === undefined) return OK;
  if (isBelowMinimum(version, status.minClientVersion)) return { kind: 'update-required', status };
  return status.state === 'ok' ? OK : { kind: 'notice', state: status.state, status };
}

const DEV_STATES = ['maintenance', 'degraded', 'update-required'] as const;
type DevState = (typeof DEV_STATES)[number];

/** A higher version than any real one: what `update-required` pretends the server's minimum is. */
const UNREACHABLE_VERSION = '999999.0.0';

/** The dev/e2e override as a status (no links: this is not server data). */
export function devStatus(value: string | null): ServiceStatus | null {
  const state = DEV_STATES.find((candidate): candidate is DevState => candidate === value);
  if (state === undefined) return null;
  return {
    state: state === 'update-required' ? 'ok' : state,
    minClientVersion: state === 'update-required' ? UNREACHABLE_VERSION : null,
    latestVersion: null,
    until: null,
    statusUrl: null,
    updateUrl: null,
  };
}

function devOverride(): ServiceStatus | null {
  if (typeof window === 'undefined') return null;
  return devStatus(new URLSearchParams(window.location.search).get(SERVICE_STATUS_PARAM));
}

const DEV_OVERRIDE: ServiceStatus | null = __DEV_SURFACES__ ? devOverride() : null;

export interface ServiceStatusResult {
  readonly verdict: StatusVerdict;
  /** Asks again now (the "Check again" action). */
  readonly refetch: () => void;
  readonly fetching: boolean;
}

export function useServiceStatus(version: string = __APP_VERSION__): ServiceStatusResult {
  const { api, platform } = useServices();
  const query = useQuery({
    queryKey: SERVICE_STATUS_KEY,
    queryFn: ({ signal }) =>
      DEV_OVERRIDE === null
        ? api.getServiceStatus({ platform: clientPlatform(platform), version }, { signal })
        : Promise.resolve(DEV_OVERRIDE),
    staleTime: STATUS_POLL_MS,
    refetchInterval: STATUS_POLL_MS,
    refetchOnWindowFocus: true,
    // A failure is "no news" (see above): one quiet retry, then wait for the next poll.
    retry: 1,
  });
  return {
    verdict: verdictOf(query.data, version),
    refetch: () => {
      void query.refetch();
    },
    fetching: query.isFetching,
  };
}
