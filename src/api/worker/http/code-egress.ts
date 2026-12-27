/**
 * The HTTP schemas of a code project's network (A4b.3; src/api/contract/code-egress.ts, whose `isNetworkHost` is
 * the host grammar; the runner, runner/src/egress/policy.ts, checks it again).
 */
import * as z from 'zod';
import {
  CODE_EGRESS_CANARY_WHERE,
  CODE_EGRESS_REASONS,
  CODE_PROJECT_NETWORKS,
  isNetworkHost,
  MAX_NETWORK_HOSTS,
} from '../../contract/code-egress.ts';
import { count, id, timestamp } from '../schemas.ts';

export const networkHostSchema = z.string().refine(isNetworkHost);

export const networkShape = {
  network: z.enum(CODE_PROJECT_NETWORKS),
  networkAllow: z.array(networkHostSchema).max(MAX_NETWORK_HOSTS).readonly(),
  networkBlock: z.array(networkHostSchema).max(MAX_NETWORK_HOSTS).readonly(),
  networkAssets: z.boolean(),
};

export const codeEgressRequestSchema = z
  .object({
    id,
    method: z.string().min(1).max(16),
    host: z.string().max(260),
    port: z.number().int().min(0).max(65535),
    route: z.string().nullable(),
    decision: z.enum(['allowed', 'refused']),
    reason: z.enum(CODE_EGRESS_REASONS),
    status: z.number().int().nullable(),
    bytesUp: count,
    bytesDown: count,
    canary: z.enum(CODE_EGRESS_CANARY_WHERE).nullable(),
    startedAt: timestamp,
    durationMs: count,
  })
  .readonly();

export const codeProjectEgressSchema = z
  .object({
    network: z.enum(CODE_PROJECT_NETWORKS),
    canChange: z.boolean(),
    enforcement: z.enum(['sandbox', 'local']),
    items: z.array(codeEgressRequestSchema).max(200).readonly(),
    dropped: count,
  })
  .readonly();
