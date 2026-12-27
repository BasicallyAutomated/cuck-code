/**
 * A code project's skills, hooks and tool library over HTTP (contract: src/api/contract/extensions.ts). The bounds
 * here are the server's too: a skill's name and sizes are the Agent Skills format's, a hook's matcher is tool names
 * and `*` only, and a review always names the SHA-256 it read.
 */
import * as z from 'zod';
import type { extensionsApi, SkillLevel, ToolLibraryScope, WrittenToolLanguage } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { hookRunSchema, hookSpecSchema } from './hooks.ts';
import type { HttpRoutesFor } from './types.ts';

export const SKILL_LEVEL_VALUES = ['project', 'org', 'personal'] as const satisfies readonly SkillLevel[];
const SCOPES = ['project', 'org'] as const satisfies readonly ToolLibraryScope[];
const LANGUAGES = ['node', 'python', 'sh'] as const satisfies readonly WrittenToolLanguage[];
const EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit'] as const;

/** The Agent Skills name rule (packages/agent-runtime/src/skills/format.ts › SKILL_NAME). */
export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Tool names, folders and `*`, joined by `|` (packages/agent-runtime/src/hooks/matcher.ts). */
export const HOOK_MATCHER_PATTERN = /^[A-Za-z0-9_.*-]+(?:\|[A-Za-z0-9_.*-]+)*$/;
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const levels = z.object({ project: z.boolean(), org: z.boolean(), personal: z.boolean() }).readonly();

export const codeSkillSchema = z
  .object({
    id,
    level: z.enum(SKILL_LEVEL_VALUES),
    name: z.string(),
    description: z.string(),
    body: z.string(),
    argumentHint: z.string().nullable(),
    allowedTools: z.array(z.string()).readonly(),
    disableModelInvocation: z.boolean(),
    userInvocable: z.boolean(),
    version: z.number().int().positive(),
    source: z.enum(['manual', 'import']),
    updatedAt: timestamp,
  })
  .readonly();

export const codeSkillListSchema = z
  .object({
    skills: z.array(codeSkillSchema).readonly(),
    shadowed: z.array(z.object({ id, by: z.enum(SKILL_LEVEL_VALUES) }).readonly()).readonly(),
    canWrite: levels,
  })
  .readonly();

export const saveCodeSkillRequestSchema = z
  .object({
    level: z.enum(SKILL_LEVEL_VALUES),
    name: z.string().max(64).regex(SKILL_NAME_PATTERN),
    description: z.string().trim().min(1).max(1024),
    body: z.string().trim().min(1).max(65_536),
    argumentHint: z.string().trim().max(120).nullable().exactOptional(),
    allowedTools: z.array(z.string().min(1).max(80)).max(50).readonly().exactOptional(),
    disableModelInvocation: z.boolean().exactOptional(),
    userInvocable: z.boolean().exactOptional(),
  })
  .readonly();

export const importCodeSkillRequestSchema = z
  .object({ level: z.enum(SKILL_LEVEL_VALUES), skillMd: z.string().min(1).max(70_000) })
  .readonly();

export const extensionGoneSchema = z.object({ id, deleted: z.literal(true) }).readonly();

export const codeHookSchema = hookSpecSchema
  .unwrap()
  .extend({
    enabled: z.boolean(),
    source: z.enum(['manual', 'import']),
    importedFrom: z.string().nullable(),
    reviewedBy: z.string().nullable(),
    reviewedAt: timestamp.nullable(),
    commandSha256: sha256,
    updatedAt: timestamp,
  })
  .readonly();

export const codeHookListSchema = z
  .object({
    hooks: z.array(codeHookSchema).readonly(),
    runs: z.array(hookRunSchema).readonly(),
    canManage: z.boolean(),
  })
  .readonly();

const matcher = z.string().max(200).regex(HOOK_MATCHER_PATTERN).nullable();
const command = z.string().trim().min(1).max(4_000);
const timeoutMs = z.number().int().min(100).max(600_000);

export const saveCodeHookRequestSchema = z
  .object({ event: z.enum(EVENTS), matcher, command, timeoutMs, required: z.boolean(), enabled: z.boolean() })
  .readonly();

export const codeHookPatchSchema = z
  .object({
    event: z.enum(EVENTS).exactOptional(),
    matcher: matcher.exactOptional(),
    command: command.exactOptional(),
    timeoutMs: timeoutMs.exactOptional(),
    required: z.boolean().exactOptional(),
    enabled: z.boolean().exactOptional(),
  })
  .readonly();

export const reviewCodeHookRequestSchema = z.object({ commandSha256: sha256, enable: z.boolean() }).readonly();

export const importCodeHooksRequestSchema = z
  .object({ settingsJson: z.string().min(2).max(200_000), source: z.string().trim().min(1).max(200) })
  .readonly();

const inputSchema = z.record(z.string(), z.unknown()).readonly();

export const writtenToolCandidateSchema = z
  .object({
    sessionId: id,
    name: z.string(),
    description: z.string(),
    language: z.enum(LANGUAGES),
    inputSchema,
    script: z.string(),
    scriptSha256: sha256,
  })
  .readonly();

export const libraryToolSchema = z
  .object({
    id,
    scope: z.enum(SCOPES),
    name: z.string(),
    version: count,
    description: z.string(),
    language: z.enum(LANGUAGES),
    inputSchema,
    script: z.string(),
    scriptSha256: sha256,
    reviewedBy: z.string(),
    reviewNote: z.string(),
    promotedFromSession: id.nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const toolLibrarySchema = z
  .object({
    tools: z.array(libraryToolSchema).readonly(),
    candidates: z.array(writtenToolCandidateSchema).readonly(),
    canPromote: z.object({ project: z.boolean(), org: z.boolean() }).readonly(),
  })
  .readonly();

export const promoteWrittenToolRequestSchema = z
  .object({
    sessionId: id,
    name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/),
    scope: z.enum(SCOPES),
    scriptSha256: sha256,
    reviewNote: z.string().trim().min(10).max(2_000),
  })
  .readonly();

// @gen:schemas

export const extensionsHttp = {
  listCodeSkills: codeSkillListSchema,
  saveCodeSkill: codeSkillSchema,
  importCodeSkill: codeSkillSchema,
  deleteCodeSkill: extensionGoneSchema,
  listCodeHooks: codeHookListSchema,
  createCodeHook: codeHookSchema,
  updateCodeHook: codeHookSchema,
  reviewCodeHook: codeHookSchema,
  importCodeHooks: codeHookListSchema,
  deleteCodeHook: extensionGoneSchema,
  getToolLibrary: toolLibrarySchema,
  promoteWrittenTool: libraryToolSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof extensionsApi>;
