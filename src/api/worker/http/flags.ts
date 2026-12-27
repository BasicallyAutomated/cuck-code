/** Remote feature flags over HTTP (capability `flags.remote`; contract src/api/contract/flags.ts). */
import * as z from 'zod';
import type { flagsApi } from '../../contract/index.ts';
import { id } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const flagValuesSchema = z
  .object({
    flags: z.record(z.string(), z.boolean()).readonly(),
    subject: z.object({ userId: id.nullable(), workspaceId: id.nullable() }).readonly(),
  })
  .readonly();

export const flagsHttp = {
  getFlags: flagValuesSchema,
} satisfies HttpRoutesFor<typeof flagsApi>;
