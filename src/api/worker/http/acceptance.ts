/**
 * A project's acceptance list over HTTP (round two, HORIZON, A5.46; contract: src/api/contract/acceptance.ts): the
 * answers HttpBackend validates. The accept and drop endpoints take no body.
 */
import * as z from 'zod';
import {
  CODE_ACCEPTANCE_PROPOSAL_STATUSES,
  CODE_ACCEPTANCE_STATES,
  CODE_ACCEPTANCE_VERIFY_KINDS,
  type acceptanceApi,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const verifySchema = z
  .object({ kind: z.enum(CODE_ACCEPTANCE_VERIFY_KINDS), value: z.string().min(1).max(2_000) })
  .readonly();

const commandChange = z
  .object({ value: z.string().min(1).max(2_000).nullable() })
  .readonly()
  .nullable();

const criteriaSchema = z
  .object({ id: z.string().min(1).max(64), title: z.string().min(1).max(500), verify: verifySchema })
  .readonly();

export const codeAcceptanceViewSchema = z
  .object({
    projectId: id,
    path: z.string().min(1).max(200),
    exists: z.boolean(),
    error: z.string().max(2_000).nullable(),
    enforced: z.boolean(),
    init: z.string().max(2_000).nullable(),
    smoke: z.string().max(2_000).nullable(),
    commandsChanged: z.boolean(),
    items: z
      .array(
        z
          .object({
            id: z.string().min(1).max(64),
            title: z.string().min(1).max(500),
            verify: verifySchema,
            state: z.enum(CODE_ACCEPTANCE_STATES),
            approved: z.boolean(),
            lastRun: z
              .object({
                passed: z.boolean(),
                exitCode: z.number().int().nullable(),
                at: timestamp,
                output: z.string().max(4_000),
              })
              .readonly()
              .nullable(),
          })
          .readonly(),
      )
      .max(200)
      .readonly(),
    counts: z
      .object({ total: count, passing: count, failing: count, unverified: count, unapproved: count, missing: count })
      .readonly(),
    spec: z.string().max(6_000).nullable(),
    specChanged: z.boolean(),
    proposals: z
      .array(
        z
          .object({
            id,
            reason: z.string().max(2_000),
            add: z.array(criteriaSchema).readonly(),
            change: z.array(criteriaSchema).readonly(),
            remove: z.array(z.string().min(1).max(64)).readonly(),
            init: commandChange,
            smoke: commandChange,
            status: z.enum(CODE_ACCEPTANCE_PROPOSAL_STATUSES),
            sessionId: z.string().max(100).nullable(),
            proposedAt: timestamp,
            decidedAt: timestamp.nullable(),
          })
          .readonly(),
      )
      .max(60)
      .readonly(),
    canDecide: z.boolean(),
  })
  .readonly();

export const acceptanceHttp = {
  getCodeAcceptance: codeAcceptanceViewSchema,
  acceptCodeAcceptanceProposal: codeAcceptanceViewSchema,
  dropCodeAcceptanceProposal: codeAcceptanceViewSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof acceptanceApi>;
