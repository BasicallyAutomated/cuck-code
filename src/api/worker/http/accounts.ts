/**
 * The AI accounts API over HTTP: the zod schemas. Note what is NOT here: no answer schema has a `secret` field, so a
 * server that ever sent one would have it stripped before it reached a screen (unknown keys are dropped).
 */
import * as z from 'zod';
import {
  AI_ACCOUNT_KINDS,
  CLAUDE_WHEN_OUT,
  type AiAccountScope,
  type AiBudgetWindow,
  type AiLimitReason,
  type AiPoolLevel,
  type accountsApi,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { codeTerminalSchema } from './code.ts';
import { VENDORS } from './models.ts';
import type { HttpRoutesFor } from './types.ts';

const LIMIT_REASONS = [
  'rate-limit',
  'billing',
  'budget',
  'usage-limit',
  'key-rejected',
] as const satisfies readonly AiLimitReason[];
const SCOPES = ['organization', 'person'] as const satisfies readonly AiAccountScope[];
const WINDOWS = ['day', 'week', 'month'] as const satisfies readonly AiBudgetWindow[];
const LEVELS = ['project', 'organization', 'person', 'server'] as const satisfies readonly AiPoolLevel[];

export const aiAccountStatusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('active') }).readonly(),
  z
    .object({
      kind: z.literal('limited'),
      until: timestamp,
      reason: z.enum(LIMIT_REASONS),
      since: timestamp.exactOptional(),
      recheckMinutes: count.exactOptional(),
    })
    .readonly(),
  z.object({ kind: z.literal('over-budget'), until: timestamp.nullable() }).readonly(),
  z.object({ kind: z.literal('revoked') }).readonly(),
]);

export const aiAccountBudgetSchema = z
  .object({ limit: z.number().nonnegative(), currency: z.literal('USD'), window: z.enum(WINDOWS) })
  .readonly();

export const aiAccountRuleSchema = z
  .object({
    subject: z.enum(['person', 'role', 'everyone']),
    subjectId: id.nullable(),
    effect: z.enum(['allow', 'deny']),
  })
  .readonly();

export const aiAccountSchema = z
  .object({
    id,
    label: z.string(),
    kind: z.enum(AI_ACCOUNT_KINDS),
    vendor: z.enum(VENDORS),
    scope: z.enum(SCOPES),
    ownerUserId: id.nullable(),
    secretHint: z.string(),
    baseUrl: z.string().nullable(),
    serves: z.array(z.string()).readonly(),
    status: aiAccountStatusSchema,
    budget: aiAccountBudgetSchema.nullable(),
    rules: z.array(aiAccountRuleSchema).readonly(),
    createdAt: timestamp,
  })
  .readonly();

export const aiAccountKeyCheckSchema = z
  .object({
    account: aiAccountSchema,
    check: z
      .object({
        outcome: z.enum(['ok', 'refused', 'unknown']),
        status: z.number().int().nullable(),
        detail: z.string(),
        at: timestamp,
      })
      .readonly(),
    cleared: z.boolean(),
  })
  .readonly();

export const aiAccountListSchema = z.object({ accounts: z.array(aiAccountSchema).readonly() }).readonly();

export const createAiAccountRequestSchema = z
  .object({
    label: z.string().min(1),
    vendor: z.enum(VENDORS),
    scope: z.enum(SCOPES),
    kind: z.enum(AI_ACCOUNT_KINDS).exactOptional(),
    secret: z.string().min(1).exactOptional(),
    baseUrl: z.string().exactOptional(),
    serves: z.array(z.string()).readonly().exactOptional(),
    budget: aiAccountBudgetSchema.exactOptional(),
  })
  .readonly();

export const aiAccountPatchSchema = z
  .object({
    label: z.string().min(1).exactOptional(),
    secret: z.string().min(1).exactOptional(),
    budget: aiAccountBudgetSchema.nullable().exactOptional(),
    serves: z.array(z.string()).readonly().exactOptional(),
    revoked: z.boolean().exactOptional(),
    rules: z.array(aiAccountRuleSchema).readonly().exactOptional(),
  })
  .readonly();

export const aiAccountGoneSchema = z.object({ id }).readonly();

const poolRefSchema = z.object({ level: z.enum(LEVELS), ownerId: id.nullable() }).readonly();

export const aiPoolSchema = z
  .object({
    level: z.enum(LEVELS),
    ownerId: id.nullable(),
    accountIds: z.array(id).readonly(),
    borrowFrom: poolRefSchema.nullable(),
  })
  .readonly();

export const aiPoolListSchema = z.object({ pools: z.array(aiPoolSchema).readonly() }).readonly();

export const aiBilledToSchema = z
  .object({
    projectId: id.nullable(),
    account: z
      .object({ id, label: z.string(), vendor: z.enum(VENDORS) })
      .readonly()
      .nullable(),
    poolLevel: z.enum(LEVELS).nullable(),
    poolPosition: count.nullable(),
    borrowed: z.boolean(),
    state: z.enum(['billing', 'parked', 'unassigned']),
    parkedUntil: timestamp.nullable(),
  })
  .readonly();

export const aiAccountUsageSchema = z
  .object({
    accountId: id,
    windowFrom: timestamp,
    windowTo: timestamp,
    requests: count,
    spent: z.number().nullable(),
    currency: z.literal('USD'),
    unpricedRequests: count,
    budget: aiAccountBudgetSchema.nullable(),
    lastLimit: z
      .object({ reason: z.enum(LIMIT_REASONS), at: timestamp, until: timestamp.nullable() })
      .readonly()
      .nullable(),
    resetsAt: timestamp.nullable(),
    remaining: z.null(),
  })
  .readonly();

/** The query of `getAiBilledTo`, as it arrives in a URL. */
export const aiBilledToQuerySchema = z.object({ projectId: id.exactOptional() }).readonly();

const claudeAccountRefSchema = z.object({ id, label: z.string(), kind: z.enum(AI_ACCOUNT_KINDS) }).readonly();

export const claudeAccountAssignmentSchema = z
  .object({
    projectId: id,
    account: claudeAccountRefSchema.nullable(),
    source: z.enum(['project', 'default']).nullable(),
    useForSessions: z.boolean(),
    whenOut: z.enum(CLAUDE_WHEN_OUT),
    sessions: z.enum(['claude-code', 'agent']),
  })
  .readonly();

export const setClaudeSessionsRequestSchema = z
  .object({ useForSessions: z.boolean().exactOptional(), whenOut: z.enum(CLAUDE_WHEN_OUT).exactOptional() })
  .strict()
  .refine((body) => body.useForSessions !== undefined || body.whenOut !== undefined)
  .readonly();

export const claudeLaunchPlaceSchema = z
  .object({
    projectId: id,
    account: claudeAccountRefSchema.nullable(),
    configFolder: z.string().nullable(),
    projectFolder: z.string().nullable(),
  })
  .readonly();

export const claudeCodeInstallSchema = z
  .object({ installed: z.boolean(), version: z.string().nullable(), checkedAt: timestamp })
  .readonly();

export const openClaudeSignInTerminalRequestSchema = z
  .object({
    action: z.enum(['sign-in', 'sign-out']),
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(500),
  })
  .strict()
  .readonly();

export const claudeDefaultAccountSchema = z.object({ account: claudeAccountRefSchema.nullable() }).readonly();

export const setClaudeAccountRequestSchema = z.object({ accountId: id.nullable() }).readonly();

export const claudeRolloverStatusSchema = z
  .object({ state: z.literal('not_available'), reason: z.literal('terms') })
  .readonly();

export const claudeSignInStateSchema = z
  .object({
    accountId: id,
    state: z.enum(['signed-in', 'not-signed-in', 'not-installed', 'unknown', 'api-key']),
    claudeCodeVersion: z.string().nullable(),
    signInCommand: z.string().nullable(),
    configFolder: z.string().nullable(),
  })
  .readonly();

export const claudeLaunchKeySchema = z
  .object({ projectId: id, accountId: id, label: z.string(), key: z.string().min(1) })
  .readonly();

export const claudeSignInProgressSchema = z
  .object({
    terminalId: id,
    accountId: id,
    action: z.enum(['sign-in', 'sign-out']),
    stage: z.enum(['starting', 'waiting-for-code', 'checking', 'signed-in', 'signed-out', 'failed', 'unreadable']),
    url: z.string().nullable(),
    promptSeen: z.boolean(),
    lines: z.array(z.string()).readonly(),
    exited: z.boolean(),
    exitCode: z.number().int().nullable(),
    deviceCode: z.string().nullable().exactOptional(),
  })
  .readonly();

/** The code Anthropic's page shows: trimmed by the server first, so surrounding spaces are not refused here. */
export const CLAUDE_SIGN_IN_CODE_MAX = 2048;
export const sendClaudeSignInCodeRequestSchema = z
  .object({
    code: z
      .string()
      .min(1)
      .max(CLAUDE_SIGN_IN_CODE_MAX + 64),
  })
  .strict()
  .readonly();

// @gen:schemas

export const accountsHttp = {
  listAiAccounts: aiAccountListSchema,
  createAiAccount: aiAccountSchema,
  updateAiAccount: aiAccountSchema,
  deleteAiAccount: aiAccountGoneSchema,
  getAiAccountUsage: aiAccountUsageSchema,
  checkAiAccountKey: aiAccountKeyCheckSchema,
  listAiPools: aiPoolListSchema,
  setAiPool: aiPoolSchema,
  getAiBilledTo: aiBilledToSchema,
  getClaudeAccount: claudeAccountAssignmentSchema,
  setClaudeAccount: claudeAccountAssignmentSchema,
  getClaudeRollover: claudeRolloverStatusSchema,
  getClaudeSignIn: claudeSignInStateSchema,
  openClaudeKey: claudeLaunchKeySchema,
  getClaudeDefault: claudeDefaultAccountSchema,
  setClaudeDefault: claudeDefaultAccountSchema,
  setClaudeSessions: claudeAccountAssignmentSchema,
  getClaudeCode: claudeCodeInstallSchema,
  getClaudeLaunch: claudeLaunchPlaceSchema,
  openClaudeSignInTerminal: codeTerminalSchema,
  closeClaudeSignInTerminal: codeTerminalSchema,
  getClaudeSignInProgress: claudeSignInProgressSchema,
  sendClaudeSignInCode: claudeSignInProgressSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof accountsApi>;
