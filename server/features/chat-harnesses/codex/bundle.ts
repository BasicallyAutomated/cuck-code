/**
 * A Codex project as a transfer bundle (format v1, src/api/contract/claude-transfer.ts), so the Claude Code transfer's
 * own writer (../../claude-transfer/apply.ts) indexes it exactly as it indexes a Claude Code project. Pure: the reads
 * are ./import.ts's.
 *
 *   transcripts/<thread>.json          each chat (a rollout whose folder is the project's, the newest CODEX_IMPORT_CHATS),
 *                                      its turns' words and the tools they called, read by ../../sessions/codex-rollout-parse.ts
 *   instructions/project/<path>        each AGENTS.md in the project (the session reads them in place)
 *   instructions/project/.claude/rules/codex/<file>.md
 *                                      each AGENTS.override.md and each file Codex's `project_doc_fallback_filenames`
 *                                      names (Codex reads them in AGENTS.md's place: here they become rules)
 *   instructions/user/CLAUDE.md        the person's own `$CODEX_HOME/AGENTS.md` (applied only when they ask for it)
 *   memory/codex-config.md             Codex's config (`config.toml`), its secrets removed, as a reference note
 *   memory/codex-memory-<name>.md      the notes Codex keeps in `$CODEX_HOME/memories`, as Codex wrote them
 *   redactions.json                    what the secret scan removed, by place only
 *
 * Every text goes through the ONE secret scan (server/core/secrets/text-scan.ts), and the config's own credentials
 * (an MCP server's `env`, `http_headers`, anything named a key, token or secret) are removed before it.
 */
import { createHash } from 'node:crypto';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_PATHS,
  CLAUDE_TRANSFER_VERSION,
  isSafeBundlePath,
  type ClaudeTranscript,
  type ClaudeTranscriptTurn,
  type ClaudeTransferBounds,
  type ClaudeTransferManifest,
  type ClaudeTransferRedaction,
  type ClaudeTransferTruncation,
} from '../../../../src/api/contract/index.ts';
import { redactSecretsInText, SecretNames } from '../../../core/secrets/text-scan.ts';
import type { TranscriptTurn } from '../../sessions/claude-transcript-parse.ts';
import type { HarnessImportBundle } from '../registry.ts';

/** The most chats one import carries, newest first. */
export const CODEX_IMPORT_CHATS = 50;

export const CODEX_IMPORT_BOUNDS: ClaudeTransferBounds = {
  ...CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  maxFileBytes: 1024 * 1024,
  transcriptSessions: CODEX_IMPORT_CHATS,
  turnsPerSession: 2_000,
  maxTurnBytes: 16 * 1024,
};

/** One Codex chat: its thread and its turns, as the rollout reader read them. */
export interface CodexChat {
  readonly threadId: string;
  readonly startedAt: number | null;
  readonly lastAt: number | null;
  readonly turns: readonly TranscriptTurn[];
}

export interface CodexBundleInput {
  readonly exporter: string;
  readonly exportedAt: string;
  /** The project's folder on this machine (the chats' working folder), and where Codex keeps its state, as shown. */
  readonly folder: string;
  readonly storage: string;
  /** Newest first. */
  readonly chats: readonly CodexChat[];
  /** AGENTS.md files in the project, by repo-relative path. */
  readonly instructions: readonly { readonly path: string; readonly text: string }[];
  /** AGENTS.override.md and the config's fallback files, by repo-relative path. */
  readonly ruleFiles: readonly { readonly path: string; readonly text: string }[];
  /** The person's own `$CODEX_HOME/AGENTS.md`, or null. */
  readonly userInstructions: string | null;
  /** `$CODEX_HOME/config.toml`, or null. */
  readonly config: string | null;
  /** The notes in `$CODEX_HOME/memories`, by file name. */
  readonly memories: readonly { readonly name: string; readonly text: string }[];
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

function cut(text: string, max: number): { readonly text: string; readonly cut: boolean } {
  const bytes = utf8(text);
  if (bytes.length <= max) return { text, cut: false };
  return { text: new TextDecoder().decode(bytes.slice(0, max)).replace(/�$/, ''), cut: true };
}

/** A TOML key whose value is a credential, or a table that holds them (an MCP server's `env`, its headers). */
const CREDENTIAL_KEY = /(key|token|secret|password|passwd|authorization|bearer|cookie|credential)/i;
const CREDENTIAL_TABLE = /\.(env|http_headers|env_http_headers)\]\s*$/;

/**
 * Codex's config with its credentials removed: every value of a key named like one, every value of an `env` or
 * headers table, and every inline `env = { … }` / `http_headers = { … }`. What is left says how Codex was set up
 * (models, policies, MCP servers by name and command, profiles), never what signs anything in.
 */
export function configWithoutCredentials(toml: string): string {
  let inCredentialTable = false;
  return toml
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('[')) {
        inCredentialTable = CREDENTIAL_TABLE.test(trimmed);
        return line;
      }
      const pair = /^(\s*)([A-Za-z0-9_."-]+)\s*=\s*(.*)$/.exec(line);
      if (pair === null) return line;
      const [, indent = '', key = '', value = ''] = pair;
      if (inCredentialTable || CREDENTIAL_KEY.test(key)) return `${indent}${key} = "[removed]"`;
      if (/^(env|http_headers|env_http_headers)$/.test(key) && value.trim().startsWith('{'))
        return `${indent}${key} = { } # removed`;
      return line;
    })
    .join('\n');
}

const note = (name: string, description: string, fence: string, body: string): string =>
  [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    'type: reference',
    '---',
    '',
    '```' + fence,
    body.trimEnd(),
    '```',
    '',
  ].join('\n');

/** One chat's turns as transcript turns: the person's words, then the answer's words and the tools it called. */
export function transcriptTurnsOf(
  turns: readonly TranscriptTurn[],
): { role: 'user' | 'assistant'; at: number; text: string; tools: string[] }[] {
  return turns.flatMap((turn) => {
    const words = turn.steps
      .flatMap((step) => (step.kind === 'model' && step.text !== '' ? [step.text] : []))
      .join('\n\n');
    const tools = turn.steps.flatMap((step) => (step.kind === 'model' ? step.toolCalls.map((call) => call.name) : []));
    return [
      { role: 'user' as const, at: turn.startedAt, text: turn.input, tools: [] },
      { role: 'assistant' as const, at: turn.endedAt, text: words, tools },
    ];
  });
}

/** The bundle (checked by `parseBundleFiles` before anything is written). */
export function buildCodexBundle(input: CodexBundleInput): HarnessImportBundle {
  const bounds = CODEX_IMPORT_BOUNDS;
  const names = new SecretNames();
  const redactions: ClaudeTransferRedaction[] = [];
  const truncated: ClaudeTransferTruncation[] = [];
  const texts = new Map<string, string>();
  let scanned = 0;

  const putText = (bundlePath: string, raw: string): boolean => {
    if (!isSafeBundlePath(bundlePath) || texts.has(bundlePath)) return false;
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
    return true;
  };

  let instructionFiles = 0;
  for (const file of input.instructions)
    if (putText(`${P.instructionsDir}/${file.path}`, file.text)) instructionFiles += 1;
  for (const file of input.ruleFiles) {
    const marker = `<!-- From Codex: ${file.path}, which Codex read in AGENTS.md's place. -->\n`;
    if (putText(`${P.instructionsDir}/.claude/rules/codex/${flatName(file.path)}.md`, `${marker}${file.text}`))
      instructionFiles += 1;
  }
  const userInstructions = input.userInstructions !== null && putText(P.userInstructions, input.userInstructions);

  let memoryFiles = 0;
  let configFiles = 0;
  if (input.config !== null) {
    const body = configWithoutCredentials(input.config);
    if (
      putText(
        `${P.memoryDir}/codex-config.md`,
        note(
          'Codex config (config.toml)',
          'How Codex was set up on this machine: its config.toml, credentials removed',
          'toml',
          body,
        ),
      )
    ) {
      memoryFiles += 1;
      configFiles += 1;
    }
  }
  for (const memory of input.memories)
    if (putText(`${P.memoryDir}/codex-memory-${flatName(memory.name)}.md`, memory.text)) memoryFiles += 1;

  // The chats, newest first, as transcripts: words redacted, each turn cut to its bound.
  let turnsKept = 0;
  let messages = 0;
  const chats = input.chats.slice(0, bounds.transcriptSessions);
  if (input.chats.length > chats.length)
    truncated.push({ path: P.transcriptsDir, reason: 'over_count', kept: chats.length, total: input.chats.length });
  for (const chat of chats) {
    const bundlePath = `${P.transcriptsDir}/${chat.threadId.replace(/[^A-Za-z0-9._-]/g, '_')}.json`;
    const all = transcriptTurnsOf(chat.turns);
    const from = Math.max(0, all.length - bounds.turnsPerSession);
    if (from > 0) truncated.push({ path: bundlePath, reason: 'turns_cut', kept: all.length - from, total: all.length });
    const turns: ClaudeTranscriptTurn[] = all.slice(from).map((turn, offset) => {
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
        index: from + offset,
        role: turn.role,
        at: iso(turn.at),
        text: clean.text,
        textTruncated: sized.cut,
        tools: turn.tools.filter((name) => name.trim() !== '').map((name) => name.slice(0, 200)),
      };
    });
    turnsKept += turns.length;
    messages += all.length;
    const transcript: ClaudeTranscript = {
      sessionId: chat.threadId,
      startedAt: iso(chat.startedAt),
      lastAt: iso(chat.lastAt),
      totalTurns: all.length,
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
    source: { projectPath: input.folder, slug: `codex:${flatName(input.folder)}`, claudeDir: input.storage },
    parts: {
      memory: memoryFiles > 0,
      instructions: instructionFiles > 0,
      userInstructions,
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
  return { files, chats: chats.length, messages, instructionFiles, configFiles };
}
