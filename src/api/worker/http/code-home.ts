/**
 * The Code tab's home over HTTP (contract: src/api/contract/code-home.ts): folders of projects, each card's activity,
 * and the pins of every kind. The pin list is TOLERANT: a pin of a kind this build does not know (a newer server), or
 * one it cannot read, is dropped, never a failure of the whole list ("Pinned sessions could not load"). The server
 * answers through the strict `codePinListStrictSchema`, so a pin of its own it cannot describe still fails its tests.
 */
import * as z from 'zod';
import {
  CODE_PIN_KINDS,
  CODE_PIN_TARGET_KINDS,
  CODE_PROJECT_GROUP_NAME_MAX,
  CODE_PROJECT_GROUPS_MAX,
  type CodePin,
  type codeHomeApi,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { codeProjectSchema, codeSessionSchema } from './code.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeProjectGroupSchema = z
  .object({
    id,
    name: z.string().min(1).max(CODE_PROJECT_GROUP_NAME_MAX),
    projectIds: z.array(id).readonly(),
    pinnedAt: timestamp.nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const codeProjectGroupListSchema = z
  .object({ groups: z.array(codeProjectGroupSchema).max(CODE_PROJECT_GROUPS_MAX).readonly() })
  .readonly();

/** A folder's name: no control characters, trimmed, 1 to 80 characters (the server compares names without case). */
const groupName = z
  .string()
  .trim()
  .min(1)
  .max(CODE_PROJECT_GROUP_NAME_MAX)
  .refine((name) => !/\p{Cc}/u.test(name));

export const createCodeProjectGroupRequestSchema = z
  .object({ name: groupName, projectIds: z.array(id).max(500).readonly().exactOptional() })
  .strict()
  .readonly();

export const updateCodeProjectGroupRequestSchema = z.object({ name: groupName }).strict().readonly();

export const placeCodeProjectRequestSchema = z.object({ groupId: id.nullable() }).strict().readonly();

export const codeProjectActivitySchema = z
  .object({
    projectId: id,
    lastActivityAt: timestamp.nullable(),
    sessions: count,
    running: count,
    waiting: count,
  })
  .readonly();

export const codeProjectActivityListSchema = z
  .object({ projects: z.array(codeProjectActivitySchema).readonly() })
  .readonly();

const [SESSION, PROJECT, GROUP] = CODE_PIN_KINDS;

export const codePinSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal(SESSION),
      pinnedAt: timestamp,
      session: codeSessionSchema,
      projectName: z.string().nullable(),
    })
    .readonly(),
  z.object({ kind: z.literal(PROJECT), pinnedAt: timestamp, project: codeProjectSchema }).readonly(),
  z.object({ kind: z.literal(GROUP), pinnedAt: timestamp, group: codeProjectGroupSchema }).readonly(),
]);

/** Every pin as the server must describe it (its answers are checked against this, never the tolerant list). */
export const codePinListStrictSchema = z.object({ pins: z.array(codePinSchema).readonly() }).readonly();

/**
 * The pins a client keeps: the items that read as a pin of a known kind. Anything else (a kind this build has never
 * heard of, a pin it cannot read) is skipped, so the rest still show.
 */
const knownPins = z
  .array(z.union([codePinSchema, z.unknown()]))
  .readonly()
  .transform((items): readonly CodePin[] =>
    items.flatMap((item) => {
      const pin = codePinSchema.safeParse(item);
      return pin.success ? [pin.data] : [];
    }),
  );

export const codePinListSchema = z.object({ pins: knownPins }).readonly();

export const setCodePinRequestSchema = z
  .object({ kind: z.enum(CODE_PIN_TARGET_KINDS), targetId: id, pinned: z.boolean() })
  .strict()
  .readonly();

export const codePinStateSchema = z
  .object({ kind: z.enum(CODE_PIN_TARGET_KINDS), targetId: id, pinnedAt: timestamp.nullable() })
  .readonly();

export const codeHomeHttp = {
  listCodeProjectGroups: codeProjectGroupListSchema,
  createCodeProjectGroup: codeProjectGroupSchema,
  updateCodeProjectGroup: codeProjectGroupSchema,
  deleteCodeProjectGroup: codeProjectGroupListSchema,
  placeCodeProject: codeProjectGroupListSchema,
  listCodeProjectActivity: codeProjectActivityListSchema,
  listCodePins: codePinListSchema,
  setCodePin: codePinStateSchema,
} satisfies HttpRoutesFor<typeof codeHomeApi>;
