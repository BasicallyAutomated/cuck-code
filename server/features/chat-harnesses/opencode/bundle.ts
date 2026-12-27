/**
 * An OpenCode project as a transfer bundle (format v1, src/api/contract/claude-transfer.ts), so the Claude Code
 * transfer's own writer (../../claude-transfer/apply.ts) indexes it exactly as it indexes a Claude Code project. Pure:
 * the reads are ./import.ts's.
 *
 *   transcripts/<chat>.json            each chat (the newest CHATS), its turns' words and the tools they called
 *   instructions/project/<path>        each AGENTS.md / CLAUDE.md in the project (the session reads the root ones in
 *                                      place; nested ones and ones the project does not hold become rules)
 *   instructions/project/.claude/rules/opencode/<file>.md
 *                                      each file OpenCode's `instructions` setting names (a rules file each)
 *   memory/opencode-*.md               its config (`opencode.json`) and its own agents and commands (`.opencode/`), as
 *                                      reference notes and documents
 *   redactions.json                    what the secret scan removed, by place only
 *
 * Every text goes through the ONE secret scan (server/core/secrets/text-scan.ts): a value becomes `[secret:NAME]`.
 */
import { createHash } from 'node:crypto';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_PATHS,
  CLAUDE_TRANSFER_VERSION,
  isSafeBundlePath,
  type ClaudeTranscript,
  type ClaudeTransferBounds,
  type ClaudeTransferManifest,
  type ClaudeTransferRedaction,
  type ClaudeTransferTruncation,
} from '../../../../src/api/contract/index.ts';
import { redactSecretsInText, SecretNames } from '../../../core/secrets/text-scan.ts';
import type { OpenCodeChat } from './store.ts';

/** The most chats one import carries (the format's own ceiling), newest first. */
export const OPENCODE_IMPORT_CHATS = 50;

export const OPENCODE_IMPORT_BOUNDS: ClaudeTransferBounds = {
  ...CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  maxFileBytes: 1024 * 1024,
  transcriptSessions: OPENCODE_IMPORT_CHATS,
  turnsPerSession: 2_000,
  maxTurnBytes: 16 * 1024,
};

export interface OpenCodeBundleInput {
  readonly exporter: string;
  readonly exportedAt: string;
  readonly project: { readonly id: string; readonly worktree: string };
  /** Where OpenCode keeps its state here, as shown. */
  readonly storage: string;
  readonly chats: readonly OpenCodeChat[];
  /** AGENTS.md / CLAUDE.md files in the project, by repo-relative path. */
  readonly instructions: readonly { readonly path: string; readonly text: string }[];
  /** Files OpenCode's `instructions` setting names, by repo-relative path. */
  readonly configInstructions: readonly { readonly path: string; readonly text: string }[];
  /** Its config and its own agents and commands, by repo-relative path. */
  readonly config: readonly { readonly path: string; readonly text: string }[];
}

export interface OpenCodeBundle {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly chats: number;
  readonly messages: number;
  readonly instructionFiles: number;
  readonly configFiles: number;
}

const P = CLAUDE_TRANSFER_PATHS;
const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** A repo path as one bundle file name (`docs/style guide.md` → `docs-style-guide.md`). */
export const flatName = (repoPath: string): string =>
  repoPath
    .replace(/\.md$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'file';

/** Cuts a text to `max` bytes of UTF-8 (whole characters). */
function cut(text: string, max: number): { readonly text: string; readonly cut: boolean } {
  const bytes = utf8(text);
  if (bytes.length <= max) return { text, cut: false };
  return { text: new TextDecoder().decode(bytes.slice(0, max)).replace(/�$/, ''), cut: true };
}

const configNote = (repoPath: string, kind: string, body: string): string =>
  [
    '---',
    `name: OpenCode ${kind} (${repoPath})`,
    `description: How OpenCode was set up for this project: ${repoPath}, as OpenCode read it`,
    'type: reference',
    '---',
    '',
    '```' + (repoPath.endsWith('.md') ? 'markdown' : 'json'),
    body.trimEnd(),
    '```',
    '',
  ].join('\n');

/** The bundle (checked by `parseBundleFiles` before anything is written). */
export function buildOpenCodeBundle(input: OpenCodeBundleInput): OpenCodeBundle {
  const bounds = OPENCODE_IMPORT_BOUNDS;
  const names = new SecretNames();
  const redactions: ClaudeTransferRedaction[] = [];
  const truncated: ClaudeTransferTruncation[] = [];
  const texts = new Map<string, string>();
  let scanned = 0;

  const putText = (bundlePath: string, raw: string): void => {
    if (!isSafeBundlePath(bundlePath) || texts.has(bundlePath)) return;
    const sized = cut(raw, bounds.maxFileBytes);
    if (sized.cut)
      truncated.push({
        path: bundlePath,
        reason: 'file_too_large',
        kept: bounds.maxFileBytes,
        total: utf8(raw).length,
      });
    const clean = redactSecretsInText(sized.text, names);
    scanned += 1;
    for (const hit of clean.found)
      redactions.push({ path: bundlePath, line: hit.line, field: null, rule: hit.rule, name: hit.name });
    texts.set(bundlePath, clean.text);
  };

  let instructionFiles = 0;
  for (const file of input.instructions) {
    putText(`${P.instructionsDir}/${file.path}`, file.text);
    instructionFiles += 1;
  }
  for (const file of input.configInstructions) {
    putText(`${P.instructionsDir}/.claude/rules/opencode/${flatName(file.path)}.md`, file.text);
    instructionFiles += 1;
  }
  let memoryFiles = 0;
  for (const file of input.config) {
    const kind = file.path.startsWith('.opencode/') ? (file.path.split('/')[1] ?? 'setting') : 'config';
    putText(`${P.memoryDir}/opencode-${flatName(file.path)}.md`, configNote(file.path, kind, file.text));
    memoryFiles += 1;
  }

  // The chats, newest first, as transcripts: words redacted, each turn cut to its bound.
  let turnsKept = 0;
  let messages = 0;
  const chats = input.chats.slice(0, bounds.transcriptSessions);
  if (input.chats.length > chats.length)
    truncated.push({
      path: P.transcriptsDir,
      reason: 'over_count',
      kept: chats.length,
      total: input.chats.length,
    });
  for (const chat of chats) {
    const bundlePath = `${P.transcriptsDir}/${chat.id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`;
    const from = Math.max(0, chat.turns.length - bounds.turnsPerSession);
    if (from > 0)
      truncated.push({
        path: bundlePath,
        reason: 'turns_cut',
        kept: chat.turns.length - from,
        total: chat.turns.length,
      });
    const turns = chat.turns.slice(from).map((turn, offset) => {
      const index = from + offset;
      const sized = cut(turn.text, bounds.maxTurnBytes);
      const clean = redactSecretsInText(sized.text, names);
      for (const hit of clean.found)
        redactions.push({
          path: bundlePath,
          line: null,
          field: `turns[${String(offset)}].text`,
          rule: hit.rule,
          name: hit.name,
        });
      return {
        index,
        role: turn.role,
        at: iso(turn.at),
        text: clean.text,
        textTruncated: sized.cut,
        tools: turn.tools.filter((name) => name.trim() !== '').map((name) => name.slice(0, 200)),
      };
    });
    turnsKept += turns.length;
    messages += chat.turns.length;
    const transcript: ClaudeTranscript = {
      sessionId: chat.id,
      startedAt: iso(chat.createdAt),
      lastAt: iso(chat.updatedAt),
      totalTurns: chat.turns.length,
      keptFrom: from,
      turns,
    };
    scanned += 1;
    texts.set(bundlePath, JSON.stringify(transcript));
  }
  if (redactions.length > 0) texts.set(P.redactions, JSON.stringify(redactions));

  const files = new Map<string, Uint8Array>();
  for (const [name, value] of texts) files.set(name, utf8(value));
  const listed = [...files.entries()]
    .map(([name, bytes]) => ({ path: name, bytes: bytes.length, sha256: sha(bytes) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byRule: Record<string, number> = {};
  for (const redaction of redactions) byRule[redaction.rule] = (byRule[redaction.rule] ?? 0) + 1;
  const manifest: ClaudeTransferManifest = {
    format: CLAUDE_TRANSFER_FORMAT,
    version: CLAUDE_TRANSFER_VERSION,
    exportedAt: input.exportedAt,
    exporter: input.exporter,
    source: { projectPath: input.project.worktree, slug: input.project.id, claudeDir: input.storage },
    parts: {
      memory: memoryFiles > 0,
      instructions: instructionFiles > 0,
      userInstructions: false,
      plans: false,
      ledger: false,
      workflows: false,
      transcripts: chats.length > 0,
    },
    counts: {
      memoryFiles,
      instructionFiles,
      plans: 0,
      ledger: { done: 0, inProgress: 0, open: 0 },
      workflowRuns: 0,
      agents: 0,
      transcripts: chats.length,
      turns: turnsKept,
    },
    bounds,
    secretScan: { filesScanned: scanned, redactions: redactions.length, byRule },
    plans: [],
    files: listed,
    truncated,
  };
  files.set(P.manifest, utf8(JSON.stringify(manifest)));
  return { files, chats: chats.length, messages, instructionFiles, configFiles: input.config.length };
}
