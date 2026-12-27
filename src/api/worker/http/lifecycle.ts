/** The service status over HTTP (capability `lifecycle.statusChecks`). */
import * as z from 'zod';
import type { ClientPlatform, lifecycleApi, ServiceState } from '../../contract/index.ts';
import { timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const STATES = ['ok', 'degraded', 'maintenance'] as const satisfies readonly ServiceState[];

/** `x.y.z` with an optional pre-release (`1.4.0-beta.2`); build metadata is not compared, so it is refused. */
export const versionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

const httpsUrl = z.url({ protocol: /^https$/ });

export const serviceStatusSchema = z
  .object({
    state: z.enum(STATES),
    minClientVersion: versionSchema.nullable(),
    latestVersion: versionSchema.nullable(),
    until: timestamp.nullable(),
    statusUrl: httpsUrl.nullable(),
    updateUrl: httpsUrl.nullable(),
  })
  .readonly();

const PLATFORMS = ['web', 'desktop', 'android', 'ios'] as const satisfies readonly ClientPlatform[];

/** GET /v1/status's query (what a server validates; the client builds it). */
export const serviceStatusQuerySchema = z.object({ platform: z.enum(PLATFORMS), version: versionSchema }).readonly();

// @gen:schemas

export const lifecycleHttp = {
  getServiceStatus: serviceStatusSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof lifecycleApi>;
