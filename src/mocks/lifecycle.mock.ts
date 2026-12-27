/**
 * Stub data for the service status (GET /v1/status). ALL lifecycle mock data lives here. `populated` is a healthy
 * service that serves every version; `empty` is the same (a status has no "nothing to show").
 */
import type { ServiceStatus } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const OK: ServiceStatus = {
  state: 'ok',
  minClientVersion: null,
  latestVersion: null,
  until: null,
  statusUrl: null,
  updateUrl: null,
};

export const serviceStatusMock = {
  populated: OK,
  empty: OK,
  error: apiError('unavailable', 'Status service unavailable.', 'mock-req-get-service-status', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<ServiceStatus>;

export function createLifecycleMocks() {
  return {
    getServiceStatus: serviceStatusMock,
    // @gen:mock-variants
  };
}
