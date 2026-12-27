/**
 * What each analysis subagent hands back (A2d.6): its final message carries one JSON object in its role's shape,
 * checked here. Anything else is a failed run (the report says so), never half-read. Every string is bounded, so a
 * subagent cannot fill the report.
 */
import * as z from 'zod';
import type { CodeImportAnalysisRole } from '../../../../src/api/contract/index.ts';

const text = (max: number) => z.string().trim().min(1).max(max);
const source = z.string().max(400).nullable().default(null);

export const ROLE_OUTPUTS = {
  architect: z.object({
    brief: text(8000),
    modules: z
      .array(z.object({ path: text(300), purpose: text(600) }))
      .max(80)
      .default([]),
  }),
  // Per folder (2026-11-21): a nested folder's rules stay that folder's, never merged into one text. An answer
  // in the older one-text shape still reads, as the root's.
  instructions: z.union([
    z.object({
      folders: z
        .array(
          z.object({
            dir: z
              .string()
              .trim()
              .max(300)
              .transform((dir) => dir.replace(/^\.?\/+|\/+$/g, '')),
            instructions: text(12_000),
            sources: z.array(text(300)).max(40).default([]),
          }),
        )
        .min(1)
        .max(80),
    }),
    z
      .object({ instructions: text(12_000), sources: z.array(text(300)).max(40).default([]) })
      .transform((one) => ({ folders: [{ dir: '', instructions: one.instructions, sources: one.sources }] })),
  ]),
  memories: z.object({
    memories: z
      .array(
        z.object({
          kind: z.enum(['fact', 'preference', 'procedure', 'tool']),
          text: text(500),
          source,
          confidence: z.number().min(0).max(1),
          personal: z.boolean().default(false),
        }),
      )
      .max(60),
  }),
  build: z.object({
    definitionOfDone: z.array(text(300)).max(20),
    notes: z.string().max(2000).default(''),
  }),
  tasks: z.object({
    tasks: z.array(z.object({ title: text(200), detail: z.string().max(1000).default(''), source })).max(60),
  }),
  converter: z.object({
    skills: z
      .array(z.object({ name: text(80), source, body: text(4000) }))
      .max(40)
      .default([]),
    roles: z
      .array(z.object({ name: text(80), source, description: text(1000) }))
      .max(40)
      .default([]),
    hooks: z
      .array(z.object({ event: text(80), command: text(500), source }))
      .max(40)
      .default([]),
    mcpServers: z
      .array(z.object({ name: text(120), source }))
      .max(40)
      .default([]),
  }),
} as const satisfies Record<CodeImportAnalysisRole, z.ZodType>;

export type RoleOutput<R extends CodeImportAnalysisRole> = z.infer<(typeof ROLE_OUTPUTS)[R]>;

/** What the analysis produced so far, by role (kept on the item so a resumed run skips a finished subagent). */
export type AnalysisOutputs = { readonly [R in CodeImportAnalysisRole]?: RoleOutput<R> };

/** The first JSON object in a subagent's final text, checked against its role's shape; null when there is none. */
export function parseRoleOutput<R extends CodeImportAnalysisRole>(role: R, final: string | null): RoleOutput<R> | null {
  if (final === null) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(final)?.[1];
  const candidates = [fenced, final.slice(final.indexOf('{'), final.lastIndexOf('}') + 1)];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate.trim() === '') continue;
    try {
      const parsed = ROLE_OUTPUTS[role].safeParse(JSON.parse(candidate));
      if (parsed.success) return parsed.data as RoleOutput<R>;
    } catch {
      // Not JSON: try the next candidate.
    }
  }
  return null;
}
