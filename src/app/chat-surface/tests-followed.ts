/**
 * The tests a reply updated to follow the person's request (2026-12-09: a test changes with the behaviour change
 * the person asked for, and they see every one): each `declare_test_update` the reply made that the app accepted,
 * one line per file with its old → new expectation, shown under the reply (./ChatMessage.tsx). Read from the tool's
 * answer (`{ paths, was, now }`), else from its call's input; a refused declaration (an error result) is not shown.
 * A Claude Code run names the lent tool `mcp__<server>__declare_test_update`.
 */
import type { MessagePart } from '../../api/contract/index.ts';

export const DECLARE_TEST_UPDATE = 'declare_test_update';

export interface FollowedTestLine {
  readonly file: string;
  readonly was: string;
  readonly now: string;
}

const isDeclaration = (name: string): boolean =>
  name === DECLARE_TEST_UPDATE || name.endsWith(`__${DECLARE_TEST_UPDATE}`);

/** `{ paths, was, now }` out of a JSON text, or null. */
function declaredIn(text: string | undefined): { paths: readonly string[]; was: string; now: string } | null {
  if (text === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { paths, was, now } = value as { paths?: unknown; was?: unknown; now?: unknown };
  if (!Array.isArray(paths) || typeof was !== 'string' || typeof now !== 'string') return null;
  return { paths: paths.filter((path): path is string => typeof path === 'string'), was, now };
}

/** One line per file the reply's accepted declarations name, in order (a file declared twice: its last). */
export function testsFollowedOf(parts: readonly MessagePart[] | undefined): readonly FollowedTestLine[] {
  if (parts === undefined) return [];
  const results = new Map<string, Extract<MessagePart, { readonly type: 'tool_result' }>>();
  for (const part of parts) if (part.type === 'tool_result') results.set(part.toolCallId, part);
  const lines = new Map<string, FollowedTestLine>();
  for (const part of parts) {
    if (part.type !== 'tool_call' || !isDeclaration(part.name)) continue;
    const result = results.get(part.id);
    if (result === undefined || result.isError) continue;
    const declared = declaredIn(result.output) ?? declaredIn(part.input);
    if (declared === null) continue;
    for (const file of declared.paths) {
      lines.delete(file);
      lines.set(file, { file, was: declared.was, now: declared.now });
    }
  }
  return [...lines.values()];
}
