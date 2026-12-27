/**
 * The no-AI mapping of a Claude Code transfer (src/api/contract/claude-transfer.ts § Import mapping), as pure
 * functions: text in, what to write out. ./apply.ts does the writing. Nothing here calls a model or reads a clock.
 *
 *  - a memory file → a memory note (kind and anchor from CLAUDE_MEMORY_MAPPING, `name: description` plus as much of
 *    the body as fits) and the whole file kept as a knowledge document;
 *  - an instruction file (CLAUDE.md, AGENTS.md, `.claude/rules/**`, CLAUDE.local.md on opt-in) the project holds stays
 *    in place; one it does not hold becomes a rules file under `<app folder>/rules/claude/`, a nested one with
 *    `paths:` frontmatter so it loads only for work under its folder (`placeInstruction`);
 *  - the plans → knowledge documents, and the project's `plan` document (an outline past the size limit);
 *  - the ledger → a progress-board ledger file (the repo's own LEDGER.md lines left out: the board reads it already);
 *  - a workflow run → a handoff record, and all of them the project's `handoff` document.
 */
import { parseFrontmatter } from '@cuckcode/agent-runtime/tools';
import { MAX_MEMORY_CHARS } from '@cuckcode/memory';
import {
  CLAUDE_CONTINUE_CONTEXT,
  CLAUDE_MEMORY_MAPPING,
  parseClaudeMemoryFrontmatter,
  type ClaudeHandoff,
  type ClaudeLedger,
  type ClaudeLedgerLine,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import { PROJECT_DOCUMENT_MAX_CHARS } from '../../../src/api/worker/http/project-documents.ts';

/** The repo's own ledger, as the export names it: the progress board reads it from the repo. */
export const REPO_LEDGER = 'LEDGER.md';
/** What an in-progress line carries on the board (its detail), so the state survives the board's done / open. */
export const IN_PROGRESS_NOTE = 'partial (from Claude Code)';
export const NOTHING_RUNS_HERE = 'Nothing that was running in Claude Code is running here.';

export interface MemoryNote {
  readonly kind: 'fact' | 'preference' | 'procedure';
  readonly anchor: 'person' | 'project';
  readonly text: string;
  readonly name: string;
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A memory file as a note: at most MAX_MEMORY_CHARS, `[[links]]` kept as text. */
export function memoryNote(fileName: string, text: string): MemoryNote {
  const { frontmatter, body } = parseClaudeMemoryFrontmatter(text);
  const mapping = CLAUDE_MEMORY_MAPPING[frontmatter.type ?? 'project'];
  const name = frontmatter.name ?? fileName.replace(/\.md$/i, '');
  const head = frontmatter.description === null ? name : `${name}: ${frontmatter.description}`;
  const rest = flat(body);
  let note = flat(head);
  if (rest !== '') note = `${note}. ${rest}`;
  if (note.length > MAX_MEMORY_CHARS) note = `${note.slice(0, MAX_MEMORY_CHARS - 1).trimEnd()}…`;
  return { kind: mapping.kind, anchor: mapping.anchor, text: note, name };
}

/** Where the whole memory file is kept, inside the project's data folder. */
export const memoryDocumentPath = (dataFolder: string, fileName: string): string =>
  `${dataFolder}/knowledge/claude/memory/${fileName}`;

export const planDocumentPath = (dataFolder: string, planName: string): string =>
  `${dataFolder}/knowledge/claude/plans/${planName}`;

export interface RuleFile {
  /** Where it goes in the project. */
  readonly path: string;
  readonly text: string;
}

/**
 * The instruction files a transfer carries, by repo path: `CLAUDE.md` and `AGENTS.md` at any depth, `.claude/rules/**`
 * at any depth, and `CLAUDE.local.md` (only on the person's opt-in: it is private).
 */
export type InstructionFileKind = 'claude' | 'agents' | 'local' | 'rules';

export function instructionFileKind(repoPath: string): InstructionFileKind | null {
  const parts = repoPath.split('/');
  const base = parts[parts.length - 1] ?? '';
  const rules = parts.indexOf('.claude');
  if (rules >= 0 && parts[rules + 1] === 'rules' && parts.length > rules + 2 && base.endsWith('.md')) return 'rules';
  if (base === 'CLAUDE.md') return 'claude';
  if (base === 'AGENTS.md') return 'agents';
  if (base === 'CLAUDE.local.md') return 'local';
  return null;
}

/** The folder an instruction file applies under ('' for the root): a rules file's is the folder holding `.claude`. */
export function instructionDir(repoPath: string): string {
  const parts = repoPath.split('/');
  const rules = parts.indexOf('.claude');
  if (instructionFileKind(repoPath) === 'rules') return parts.slice(0, rules).join('/');
  return parts.slice(0, -1).join('/');
}

/**
 * A rules file's `paths:` frontmatter (Claude Code's conditional rules), and the text after the block: the runtime's
 * one parser (@cuckcode/agent-runtime/tools › parseFrontmatter), so what an import writes is read the same way.
 */
export function rulePaths(text: string): { readonly paths: readonly string[] | null; readonly body: string } {
  return parseFrontmatter(text);
}

const frontmatter = (paths: readonly string[]): string =>
  `---\npaths: [${paths.map((one) => JSON.stringify(one)).join(', ')}]\n---\n`;

const ruleName = (repoPath: string, kind: InstructionFileKind, dir: string): string => {
  const base = dir === '' ? 'root' : dir.split('/').join('__');
  if (kind === 'claude') return `${base}.md`;
  if (kind === 'agents') return `${base}.agents.md`;
  if (kind === 'local') return dir === '' ? 'local.md' : `${base}.local.md`;
  const rest = repoPath.split('/').slice(dir === '' ? 2 : dir.split('/').length + 2);
  return `${base}.rules.${rest.join('__')}`;
};

/**
 * Where a transferred instruction file goes: ONE mapping for the import and the transfer (2026-11-21).
 *
 *  - The project holds the file (`inTree`): it stays in place. Sessions read the root's files at start and a nested
 *    folder's CLAUDE.md / AGENTS.md when work enters that folder (the runtime's lazy loader), so nothing is copied:
 *    a copy would load on every turn and go stale the first time someone edits the real file.
 *  - It does not: it is written as a rules file under `<app folder>/rules/claude/`. A nested file's rule carries
 *    `paths: ["<dir>/**"]` frontmatter (Claude Code's conditional rules), so it loads only for work under that folder,
 *    never on every turn. A root file's rule is unconditional, as the root file is.
 *  - `.claude/rules/**`: the root's are read by every session in place; a nested folder's, which no loader reads in
 *    place, become rules scoped to that folder (its own `paths:` kept, re-based onto the folder).
 */
export type InstructionPlacement = { readonly kind: 'in-place' } | ({ readonly kind: 'rule' } & RuleFile);

export function placeInstruction(
  appFolder: string,
  repoPath: string,
  text: string,
  inTree: boolean,
): InstructionPlacement | null {
  const kind = instructionFileKind(repoPath);
  if (kind === null) return null;
  const dir = instructionDir(repoPath);
  if (inTree && !(kind === 'rules' && dir !== '')) return { kind: 'in-place' };
  const from = `<!-- From Claude Code: ${repoPath}${inTree ? '' : ', which the project does not hold'}. -->\n`;
  const where = `${appFolder}/rules/claude/${ruleName(repoPath, kind, dir)}`;
  if (kind === 'rules') {
    const own = rulePaths(text);
    const scoped =
      own.paths !== null && own.paths.length > 0
        ? own.paths.map((one) => (dir === '' ? one : `${dir}/${one.replace(/^\.?\//, '')}`))
        : dir === ''
          ? null
          : [`${dir}/**`];
    return { kind: 'rule', path: where, text: `${scoped === null ? '' : frontmatter(scoped)}${from}${own.body}` };
  }
  return { kind: 'rule', path: where, text: `${dir === '' ? '' : frontmatter([`${dir}/**`])}${from}${text}` };
}

/**
 * An ancestor folder's CLAUDE.md / AGENTS.md (D13): Claude Code applied it to the repo's work, so it becomes an
 * unconditional rules file, `inherited-<depth>[.agents].md`, marked with where it came from (after the file's own
 * frontmatter, so an `always:` list there is still read). Rewritten whole when it changed, like every rules file.
 */
export function inheritedRule(
  appFolder: string,
  inherited: { readonly depth: number; readonly file: 'CLAUDE.md' | 'AGENTS.md'; readonly original: string },
  text: string,
): RuleFile {
  const levels =
    inherited.depth === 1
      ? 'the folder holding this repo'
      : `the folder ${String(inherited.depth)} levels above this repo`;
  const marker = `<!-- Inherited from Claude Code: ${inherited.original}, the instructions of ${levels}, which Claude Code applied to the work here. -->\n`;
  const name = `inherited-${String(inherited.depth)}${inherited.file === 'AGENTS.md' ? '.agents' : ''}.md`;
  const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text);
  const body = front === null ? `${marker}${text}` : `${front[0]}${marker}${text.slice(front[0].length)}`;
  return { path: `${appFolder}/rules/claude/${name}`, text: body };
}

/** The person's own ~/.claude/CLAUDE.md, only on opt-in, as this project's rules file (written once, never over). */
export const userRule = (appFolder: string, text: string): RuleFile => ({
  path: `${appFolder}/rules/claude/user.md`,
  text: `<!-- From Claude Code: the person's own ~/.claude/CLAUDE.md, copied on their request. -->\n${text}`,
});

const HEADING = /^#{1,6}\s/;
const CHECKBOX = /^- \[( |x|X|~|-)\]\s/;

/**
 * A long plan as a fixed outline (no model): every heading, every checkbox line and the first paragraph of each
 * section, in order.
 */
export function planOutline(text: string): string {
  const out: string[] = [];
  let paragraph: 'wanted' | 'in' | 'done' = 'wanted';
  for (const row of text.split(/\r?\n/)) {
    if (HEADING.test(row)) {
      if (out.length > 0) out.push('');
      out.push(row);
      paragraph = 'wanted';
      continue;
    }
    if (CHECKBOX.test(row)) {
      out.push(row);
      if (paragraph === 'in') paragraph = 'done';
      continue;
    }
    if (row.trim() === '') {
      if (paragraph === 'in') paragraph = 'done';
      continue;
    }
    if (paragraph === 'wanted' || paragraph === 'in') {
      if (paragraph === 'wanted') out.push('');
      out.push(row);
      paragraph = 'in';
    }
  }
  return out.join('\n').trim();
}

/** The project's `plan` document from the bundle's plans: the text, or its outline when it is too long. */
export function projectPlanText(plans: readonly { readonly name: string; readonly text: string }[]): {
  readonly text: string;
  readonly outline: boolean;
} | null {
  if (plans.length === 0) return null;
  const whole =
    plans.length === 1
      ? (plans[0]?.text ?? '')
      : plans.map((plan) => `<!-- ${plan.name} -->\n${plan.text.trim()}`).join('\n\n');
  if (whole.length <= CLAUDE_CONTINUE_CONTEXT.maxPlanChars) return { text: whole.trim(), outline: false };
  const head = `<!-- An outline: the plan is ${String(whole.length)} characters; the whole text is in the project's knowledge. -->\n`;
  const outline = plans.map((plan) => planOutline(plan.text)).join('\n\n');
  // The outline is capped too: four plans' outline came to 166,028 characters (2026-11-29), past the project plan's
  // 64,000-character limit, and the transfer's plan step failed. It is cut at a line, saying how much was left out.
  const room = CLAUDE_CONTINUE_CONTEXT.maxPlanChars - head.length - 120;
  if (outline.length <= room) return { text: `${head}${outline}`, outline: true };
  const kept = outline.slice(0, room);
  const atLine = kept.lastIndexOf('\n');
  const cut = atLine > 0 ? kept.slice(0, atLine) : kept;
  return {
    text: `${head}${cut}\n\n<!-- The outline is cut here: ${String(outline.length - cut.length)} more characters of it are in the plans in the project's knowledge. -->`,
    outline: true,
  };
}

const mark = (line: ClaudeLedgerLine): string => (line.status === 'done' ? 'x' : ' ');

/** `claude-<name>.ledger.md`, named after the first plan (or `transfer`). */
export function ledgerFileName(ledger: ClaudeLedger): string {
  const plan = ledger.sources.find((source) => source !== REPO_LEDGER);
  const base = (plan?.split('/').pop() ?? 'transfer.md').replace(/\.md$/i, '').replace(/[^A-Za-z0-9._-]/g, '-');
  return `claude-${base === '' ? 'transfer' : base}.ledger.md`;
}

/**
 * The plans' ledger lines in the progress board's format (`- [ ] **ID** text`), grouped by phase. An in-progress
 * line keeps its detail and gains IN_PROGRESS_NOTE; a line with no id gets `CC<n>` (the board needs one). Null when
 * every line is the repo's own LEDGER.md.
 */
export function ledgerFileText(ledger: ClaudeLedger): string | null {
  const lines = ledger.lines.filter((line) => line.source.path !== REPO_LEDGER);
  if (lines.length === 0) return null;
  const out = [
    '# From Claude Code',
    '',
    `<!-- Written by the transfer from ${lines[0]?.source.path ?? 'the plans'}. -->`,
  ];
  let phase: string | null | undefined;
  lines.forEach((line, index) => {
    if (line.phase !== phase) {
      phase = line.phase;
      out.push('', `#### ${phase ?? 'Plan'}`);
    }
    out.push(`- [${mark(line)}] **${line.id ?? `CC${String(index + 1)}`}** ${line.text}`);
    for (const row of line.detail) out.push(/^\s/.test(row) ? row : `  ${row}`);
    if (line.status === 'in_progress' && !line.detail.some((row) => row.includes(IN_PROGRESS_NOTE))) {
      out.push(`  - ${IN_PROGRESS_NOTE}`);
    }
  });
  return `${out.join('\n')}\n`;
}

/** A workflow run as a handoff record (the contract's ClaudeHandoff without its ids). */
export function handoffOf(run: ClaudeWorkflowRun): Omit<ClaudeHandoff, 'id' | 'transferId'> {
  return {
    runId: run.runId,
    sessionId: run.sessionId,
    name: run.name,
    state: run.state,
    finished: run.agents
      .filter((agent) => agent.state === 'done')
      .map((agent) => ({ agentId: agent.agentId, label: agent.label, result: agent.result })),
    wasRunning: run.agents
      .filter((agent) => agent.state === 'live')
      .map((agent) => ({ agentId: agent.agentId, label: agent.label })),
    neverStarted: run.agents
      .filter((agent) => agent.state === 'never_started')
      .map((agent) => ({ label: agent.label })),
  };
}

const RESULT_IN_HANDOFF = 600;

/** The export time in a handoff document's first paragraph (the one part a re-export of the same state changes). */
const EXPORTED_AT = /, exported [0-9TZ:.+-]+\./u;

/**
 * Whether two handoff documents say the same thing apart from the export time: a re-export of a Claude Code folder
 * whose workflows did not move writes no new version of the `handoff` document.
 */
export const sameHandoff = (a: string, b: string): boolean =>
  a.replace(EXPORTED_AT, '.') === b.replace(EXPORTED_AT, '.');

/** How long a finished agent's result may be in the handoff document, longest first (the cap decides which). */
const RESULT_STEPS = [RESULT_IN_HANDOFF, 200, 0] as const;

function handoffLines(
  handoffs: readonly Omit<ClaudeHandoff, 'id' | 'transferId'>[],
  source: { readonly projectPath: string; readonly exportedAt: string },
  resultChars: number,
): string[] {
  const out = [
    '## Where Claude Code left off',
    '',
    `Transferred from Claude Code (${source.projectPath}), exported ${source.exportedAt}. ${NOTHING_RUNS_HERE} Re-check the live state (files, branches, tests) before you act on any of it.`,
  ];
  if (handoffs.length === 0) out.push('', 'No workflow runs were transferred.');
  for (const handoff of handoffs) {
    out.push('', `### Workflow ${handoff.name ?? handoff.runId} (${handoff.state.replace('_', ' ')})`);
    out.push('', '#### Finished');
    out.push(
      ...(handoff.finished.length === 0
        ? ['- none']
        : handoff.finished.map((agent) => {
            const result = resultChars === 0 ? '' : flat(agent.result ?? '');
            const cut = result.length > resultChars ? `${result.slice(0, resultChars)}…` : result;
            return `- ${agent.label}${cut === '' ? '' : `: ${cut}`}`;
          })),
    );
    out.push('', '#### Was running in Claude Code (not running here)');
    out.push(...(handoff.wasRunning.length === 0 ? ['- none'] : handoff.wasRunning.map((agent) => `- ${agent.label}`)));
    out.push('', '#### Never started');
    out.push(
      ...(handoff.neverStarted.length === 0 ? ['- none'] : handoff.neverStarted.map((agent) => `- ${agent.label}`)),
    );
  }
  return out;
}

/**
 * The handoffs as the project's `handoff` document: what finished, what was running, what never started. It is one
 * project document, so it fits PROJECT_DOCUMENT_MAX_CHARS (the table refuses a longer body, and the whole workflows
 * part failed with it): results get shorter first, then the document is cut at a line and says what it left out.
 * Every run's full record stays in the transfer's handoffs either way.
 */
export function handoffText(
  handoffs: readonly Omit<ClaudeHandoff, 'id' | 'transferId'>[],
  source: { readonly projectPath: string; readonly exportedAt: string },
  maxChars: number = PROJECT_DOCUMENT_MAX_CHARS,
): string {
  let lines: string[] = [];
  for (const resultChars of RESULT_STEPS) {
    lines = handoffLines(handoffs, source, resultChars);
    const text = lines.join('\n');
    if (text.length <= maxChars) return text;
  }
  const note = (named: number) =>
    `\n\n_The rest of this document was cut to fit (${String(maxChars)} characters): ${String(named)} of ${String(handoffs.length)} workflow runs are named above. Every run's full record (each agent and its result) is kept with the transfer's handoffs._`;
  const budget = maxChars - note(handoffs.length).length;
  const out: string[] = [];
  let size = 0;
  let named = 0;
  for (const line of lines) {
    const add = (out.length === 0 ? 0 : 1) + line.length;
    if (size + add > budget) break;
    out.push(line);
    size += add;
    if (line.startsWith('### Workflow ')) named += 1;
  }
  return `${out.join('\n')}${note(named)}`;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namesWord = (text: string, word: string): boolean =>
  word.length >= 2 && new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(word)}(?![A-Za-z0-9_-])`, 'i').test(text);

/**
 * The one machine (of those the person reaches) a note names by its name or id, else null. Machines are never made
 * up: a note naming a host nobody paired stays a project note (`namesHost`).
 */
export function machineNamed<M extends { readonly id: string; readonly name: string }>(
  text: string,
  machines: readonly M[],
): M | null {
  const named = machines.filter((machine) => namesWord(text, machine.name) || namesWord(text, machine.id));
  return named.length === 1 ? (named[0] ?? null) : null;
}

const IPV4 = /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\d.])/;
const SSH =
  /\bssh\s+(?:-\S+\s+(?:\S+\s+)?)*[\w.-]+@[\w.-]+|\bssh\s+(?:-p\s*\d+\s+)?[\w-]+\.(?:lan|local|internal|home)\b/i;

/** Whether a note is about infrastructure: it names an IP address or an ssh target (a host to reach). */
export const namesHost = (text: string): boolean => IPV4.test(text) || SSH.test(text);
