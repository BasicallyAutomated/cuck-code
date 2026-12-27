/**
 * Inherited instructions (D13; src/api/contract/claude-transfer.ts › ClaudeInheritedInstruction): Claude Code loads the
 * CLAUDE.md files of the folders above the one it works in, so a repo nested inside another checkout (a game inside
 * AutoHUB) worked under its parent's CLAUDE.md. Each ancestor's CLAUDE.md and AGENTS.md (up to, not including, the home
 * folder: the person's own ~/.claude/CLAUDE.md stays its own opt-in) is carried whole, through the secret scan, at
 * `instructions/inherited/<depth>/<file>`, and listed with where it came from and its size. ON by default (Claude Code
 * applied them); `--no-parent-instructions` skips them all, `--exclude inherited-<depth>` one level.
 *
 * A file over the session's cap for a rules file is marked `oversized`: the importer's loader then gives it its
 * always-load sections, its start and an index of its sections (D15) instead of a start cut short.
 */
import path from 'node:path';
import { FILE_CHARS } from '@cuckcode/agent-runtime/instructions';
import {
  CLAUDE_INHERITED_FILES,
  claudeInheritedInstructionPath,
  type ClaudeInheritedInstruction,
} from '../../../../src/api/contract/index.ts';
import type { BundleDraft } from './draft.ts';
import { ancestorsOf } from './parent.ts';
import { fileFacts } from './read.ts';

/** No cut: the redacted text is kept whole however long the markers make it. */
const UNCUT = Math.floor(Number.MAX_SAFE_INTEGER / 2);

/** The id `--exclude` and the summary name an ancestor level by. */
export const inheritedId = (depth: number): string => `inherited-${String(depth)}`;

export async function collectInherited(
  draft: BundleDraft,
  repo: string,
  home: string | null,
): Promise<ClaudeInheritedInstruction[]> {
  const out: ClaudeInheritedInstruction[] = [];
  for (const [index, ancestor] of ancestorsOf(repo, home).entries()) {
    const depth = index + 1;
    for (const file of CLAUDE_INHERITED_FILES) {
      const absolute = path.join(ancestor, file);
      if ((await fileFacts(absolute)) === null) continue;
      if (!draft.chooser.keeps('inherited_instructions', inheritedId(depth))) continue;
      const bundled = claudeInheritedInstructionPath(depth, file);
      // Never cut: the importer's loader decides what a session reads of it (its section index when oversized).
      const text = await draft.packFile(bundled, absolute, UNCUT);
      out.push({
        path: bundled,
        original: absolute,
        depth,
        file,
        bytes: Buffer.byteLength(text),
        oversized: text.length > FILE_CHARS,
      });
    }
  }
  return out;
}
