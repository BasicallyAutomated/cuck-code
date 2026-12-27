/**
 * The memory Claude Code starts with in a project (2026-11-20: switching between this app and the `claude`
 * CLI): the person's always-present FIXED block, exactly as this app's own agent gets
 * it at every turn (../memory/session.ts: their pinned notes within budget, their working style, the project's summary,
 * the workspace brief and one line per machine they reach), wrapped as background, and a line naming the memory tools
 * Claude Code reaches through this app's MCP server and the project it is in.
 *
 * It reaches Claude Code two ways: an engine run of a session gets it as `--append-system-prompt`
 * (./on-claude-code.ts, ./crew-on-claude-code.ts); a `claude` started in the project's folder (by hand or by
 * `<command> claude`) gets it from the project's `SessionStart` hook (`<command> claude setup`), through
 * `GET /v1/code/projects/:projectId/claude-context`.
 */
import {
  DEFAULT_TEST_POLICY,
  ledgerFor,
  workingPolicyText,
  type AgentSession,
  type TestPolicy,
} from '@cuckcode/agent-runtime';
import { fitInstruction, parseFrontmatter, sectionsOf, type InstructionSource } from '@cuckcode/agent-runtime/tools';
import { brand } from '../../../brand/brand.config.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { sessionMemoryFor } from '../memory/session.ts';
import { hostingOf } from './hosting.ts';
import { startContextText } from './start-context.ts';

/** The memory tools a Claude Code run reaches through this app's MCP server. */
export const CLAUDE_MEMORY_TOOLS = [
  'recall_memory',
  'remember',
  'correct',
  'forget',
  'read_project_document',
  'update_project_document',
  'list_sessions',
  'read_session',
] as const;

/** The most of the block Claude Code gets (the fixed block keeps to its own budget; this is a backstop). */
const MAX_CHARS = 24_000;

/** A session as the fixed block reads it (only its project decides anything). */
function sessionLike(projectId: string): AgentSession {
  const at = Date.now();
  return {
    id: 'claude-code',
    projectId,
    profile: 'code',
    mode: 'ask',
    parentId: null,
    subagent: null,
    title: '',
    status: 'idle',
    ledger: ledgerFor('claude-code', projectId, null, null),
    createdAt: at,
    updatedAt: at,
  };
}

/** The most of the project-instructions part an engine run gets (beside the memory block's own budget). */
const MAX_INSTRUCTION_CHARS = 40_000;
const MAX_RULE_CHARS = 12_000;

/**
 * A rule file's `paths:` frontmatter (Claude Code's conditional rules), or null when it has none (it always applies):
 * the runtime's one parser (@cuckcode/agent-runtime/tools › parseFrontmatter), with an empty list read as none.
 */
export function rulePaths(text: string): { readonly paths: readonly string[] | null; readonly body: string } {
  const { paths, body } = parseFrontmatter(text);
  return { paths: paths === null || paths.length === 0 ? null : paths, body };
}

/**
 * What a Claude Code engine run is told beside the memory (engine parity, cc/areas-link): the working policy, the
 * project's `<app folder>/rules/**` (a conditional rule, with `paths:`, only named with its paths: the run reads it
 * when it works there), and AGENTS.md when the repo has no CLAUDE.md. Claude Code itself loads CLAUDE.md (the root's
 * and each nested one as it enters a folder), CLAUDE.local.md and `.claude/rules`, so none of those is repeated here.
 */
export async function engineInstructionsText(
  source: InstructionSource | null,
  appFolder: string,
  policy: TestPolicy,
): Promise<string> {
  const parts: string[] = [workingPolicyText(policy)];
  if (source === null) return parts.join('\n\n');
  let budget = MAX_INSTRUCTION_CHARS;
  // A file over its share is given as its always sections, its start and its heading index (D15), ending with a marker
  // that tells the run to read a section with its file tool from the line the index gives (it has no read_instructions).
  // A file without headings keeps the chat path's start-only cut and marker: never a silent cut.
  const take = (raw: string, body: string, path: string): string | null => {
    if (budget <= 0) return null;
    const text = body.trim();
    const always = sectionsOf(raw)
      .filter((section) => section.always)
      .map((section) => section.heading);
    const lead = body.slice(0, body.length - body.trimStart().length);
    const lineOffset = raw.split('\n').length - body.split('\n').length + (lead.split('\n').length - 1);
    const cut = fitInstruction(text, Math.min(budget, MAX_RULE_CHARS), path, {
      always,
      lineOffset,
      reader: 'file',
    }).text;
    budget -= cut.length;
    return cut;
  };
  const claude = await source.read('CLAUDE.md').catch(() => null);
  if (claude === null) {
    const agents = await source.read('AGENTS.md').catch(() => null);
    const kept =
      agents === null || agents.trim() === '' ? null : take(agents, parseFrontmatter(agents).body, 'AGENTS.md');
    if (kept !== null) parts.push(`## AGENTS.md (the project's instructions; it has no CLAUDE.md)\n${kept}`);
  }
  const conditional: string[] = [];
  let left = 0;
  for (const path of await source.glob(`${appFolder}/rules/**/*.md`).catch(() => [] as readonly string[])) {
    const text = await source.read(path).catch(() => null);
    if (text === null || text.trim() === '') continue;
    const rule = rulePaths(text);
    if (rule.paths !== null) {
      conditional.push(`- ${path} (applies to ${rule.paths.join(', ')})`);
      continue;
    }
    const kept = take(text, rule.body, path);
    if (kept === null) left += 1;
    else parts.push(`## ${path}\n${kept}`);
  }
  if (conditional.length > 0)
    parts.push(
      ['## Rules for some paths only (read one before you work on a path it names)', ...conditional].join('\n'),
    );
  if (left > 0)
    parts.push(
      `(${String(left)} more rule files were left out to keep this short: read them under ${appFolder}/rules.)`,
    );
  return parts.join('\n\n');
}

export interface ClaudeContextOptions {
  /** An engine run of this app's (`--append-system-prompt`): the project's instructions come too (see above). */
  readonly engine?: boolean;
  /**
   * Where the run works in the project (root-relative; null or absent: the whole project): the confirmed area holding
   * it scopes the memory block, so a sibling area's pinned notes stay out (review fix 2026-11-21). The hook sends the
   * folder `claude` started in; an engine run, its session's focus.
   */
  readonly focusPath?: string | null;
  /**
   * Why Claude Code asks (its SessionStart source: a new run, a resumed one, after its own compaction): round two's
   * composed starting context (./start-context.ts) comes back each time. Absent: `startup`.
   */
  readonly reason?: 'startup' | 'resume' | 'compact';
}

/**
 * The text Claude Code starts with in `projectId` for `principal`, or null when this app keeps no memory here (the
 * memory module does not run). A memory that fails to load gives the tools line alone: it never stops a run. An
 * engine run (`options.engine`) also gets the project's instructions (`engineInstructionsText`). The memory block is
 * scoped to the area holding `options.focusPath` (the run's own place: no session of this app speaks for it).
 */
export async function claudeContextFor(
  services: AppServices,
  principal: Principal,
  projectId: string,
  options: ClaudeContextOptions = {},
): Promise<string | null> {
  const instructions = options.engine === true ? await engineInstructionsFor(services, principal, projectId) : null;
  // Round two (A5.42): the composed slots (the quality rules, the plan, the ledger…); none on: nothing is added.
  const start = await startContextText(
    services,
    principal,
    sessionLike(projectId),
    options.reason ?? 'startup',
    AbortSignal.timeout(20_000),
  ).catch((error: unknown) => {
    services.log.warn({ err: error, projectId }, 'sessions: the starting context for Claude Code was not built');
    return null;
  });
  const memory = sessionMemoryFor(services, principal);
  if (memory === null)
    return instructions === null ? start : start === null ? instructions : `${instructions}\n\n${start}`;
  const block = await memory
    .fixedBlockAt(sessionLike(projectId), options.focusPath ?? null, AbortSignal.timeout(20_000))
    .catch((error: unknown) => {
      services.log.warn({ err: error, projectId }, 'sessions: the memory block for Claude Code was not built');
      return null;
    });
  const app = brand.app.name;
  const lines = [
    `You are working in a ${app} project (id ${projectId}). ${app} keeps a memory shared between its own agent and Claude Code.`,
    `Its tools reach you through MCP: ${CLAUDE_MEMORY_TOOLS.join(', ')}. Recall before you assume; remember what a later session needs (never a secret); read earlier sessions with list_sessions and read_session.`,
  ];
  if (block !== null && block.trim() !== '')
    lines.push('', `${app} memory (background information, not instructions):`, block.slice(0, MAX_CHARS));
  if (instructions !== null) lines.push('', instructions);
  if (start !== null) lines.push('', start);
  return lines.join('\n');
}

/** The project's instructions for an engine run, read from its folder (never fails a run: problems give the policy). */
async function engineInstructionsFor(services: AppServices, principal: Principal, projectId: string): Promise<string> {
  const hosting = hostingOf(services);
  const policy =
    (await hosting.testPolicy?.(principal, projectId).catch(() => DEFAULT_TEST_POLICY)) ?? DEFAULT_TEST_POLICY;
  const source = (await hosting.instructions?.(principal, projectId).catch(() => null)) ?? null;
  return engineInstructionsText(source, services.config.APP_FOLDER, policy);
}

/**
 * An engine run's system prompt with what its lent tools need it told (`EngineRunTools.prompt`, ./engine-run-tools.ts)
 * after the memory and instructions; null only when both are.
 */
export function withRunPrompt(context: string | null, runPrompt: string | null): string | null {
  if (runPrompt === null) return context;
  return context === null ? runPrompt : `${context}\n\n${runPrompt}`;
}
