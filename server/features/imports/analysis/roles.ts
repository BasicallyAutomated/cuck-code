/**
 * The analysis subagents (A2d.6; DESIGN.md § Legacy project import, step 5): who each one is, what it is asked, the
 * subagent role it runs as, and its share of the analysis budget. Every one runs in `plan` mode (it only reads) with
 * the two project read tools, and answers with one JSON object in its role's shape (./types.ts).
 */
import type { CodeImportAnalysisRole, CodeImportInventory } from '../../../../src/api/contract/index.ts';
import type { SubagentRole } from '@cuckcode/agent-runtime';

export interface AnalysisRole {
  readonly key: CodeImportAnalysisRole;
  readonly subagent: SubagentRole;
  readonly title: string;
  /** Its share of the analysis budget (the shares add up to 1). */
  readonly share: number;
  readonly maxSteps: number;
  /** What it is asked, before the shared context and the answer format. */
  readonly ask: string;
  /** The answer's shape, in words a model follows. */
  readonly format: string;
}

export const ANALYSIS_ROLES: readonly AnalysisRole[] = [
  {
    key: 'architect',
    subagent: 'explorer',
    title: 'Architect: the brief and the module map',
    share: 0.25,
    maxSteps: 16,
    ask: 'Write the project brief (what it is, how it is built, how it runs) and a map of its modules.',
    format: '{"brief": "markdown", "modules": [{"path": "src/api", "purpose": "one sentence"}]}',
  },
  {
    key: 'instructions',
    subagent: 'researcher',
    title: 'Instructions reader',
    share: 0.15,
    maxSteps: 10,
    ask:
      'Read the instruction files other agents left (CLAUDE.md, AGENTS.md, Cursor and Copilot rules, Aider conventions) ' +
      'and write project instructions PER FOLDER: one entry for the root (dir "") and one for each folder whose files ' +
      'apply only there, never merging a folder’s rules into the root’s. CLAUDE.md and AGENTS.md files stay in place ' +
      'and are read when work enters their folder: summarise them only when other tools’ files add to them. The ' +
      'originals are kept; you only write the new text.',
    format:
      '{"folders": [{"dir": "", "instructions": "markdown", "sources": ["CLAUDE.md"]}, ' +
      '{"dir": "plugins/game", "instructions": "markdown", "sources": [".cursor/rules/game.mdc"]}]}',
  },
  {
    key: 'memories',
    subagent: 'researcher',
    title: 'Memory miner',
    share: 0.2,
    maxSteps: 14,
    ask:
      'Read memory files, plans, decision records and notes, and propose memories: facts, decisions, preferences, ' +
      'procedures and tool tips, each with the file and line it came from and your confidence (0 to 1). Mark a ' +
      'preference of one person as personal. Never copy a secret marker or a credential into a memory.',
    format:
      '{"memories": [{"kind": "fact|preference|procedure|tool", "text": "…", "source": "docs/notes.md:12", ' +
      '"confidence": 0.8, "personal": false}]}',
  },
  {
    key: 'build',
    subagent: 'verifier',
    title: 'Build prover: the definition of done',
    share: 0.1,
    maxSteps: 8,
    ask:
      'The commands below were run in a sandbox with no network; "proven" means it exited 0. Write the project’s ' +
      'definition of done from the ones that work, and say what blocks the others.',
    format: '{"definitionOfDone": ["pnpm test"], "notes": "…"}',
  },
  {
    key: 'tasks',
    subagent: 'researcher',
    title: 'Task finder',
    share: 0.1,
    maxSteps: 10,
    ask: 'Turn TODOs, backlogs and open plans into proposed tasks (none is created until a person accepts it).',
    format: '{"tasks": [{"title": "…", "detail": "…", "source": "TODO.md:3"}]}',
  },
  {
    key: 'converter',
    subagent: 'researcher',
    title: 'Converter: skills, roles, hooks and MCP servers',
    share: 0.2,
    maxSteps: 12,
    ask:
      'Find commands and skills (become skills), agent definitions (become subagent roles), hooks (listed for review: ' +
      'never switched on, a hook runs code) and MCP servers (listed as suggestions, never connected).',
    format:
      '{"skills": [{"name": "…", "source": "…", "body": "…"}], "roles": [{"name": "…", "source": "…", ' +
      '"description": "…"}], "hooks": [{"event": "…", "command": "…", "source": "…"}], "mcpServers": [{"name": "…", ' +
      '"source": "…"}]}',
  },
];

/** What every subagent is told about the project (the no-AI inventory), short. */
export function projectContext(name: string, inventory: CodeImportInventory | null): string {
  if (inventory === null) return `The project is "${name}".`;
  const list = (values: readonly string[]) => (values.length === 0 ? 'none' : values.slice(0, 20).join(', '));
  return [
    `The project is "${name}": ${String(inventory.size.files)} files, ${String(inventory.size.lines)} lines.`,
    `Languages: ${list(inventory.languages.map((entry) => entry.name))}.`,
    `Frameworks: ${list(inventory.frameworks.map((entry) => entry.name))}.`,
    `Entry points: ${list(inventory.entryPoints)}.`,
    `Other tools' files: ${list(inventory.otherTools.map((entry) => entry.path))}.`,
  ].join('\n');
}

/** The task a subagent gets: its ask, the project, any extra (the proven commands), and the answer format. */
export function taskFor(role: AnalysisRole, context: string, extra: string | null): string {
  return [
    role.ask,
    '',
    context,
    ...(extra === null ? [] : ['', extra]),
    '',
    'Use list_project_files and read_project_file. Secret values are shown as [secret:…] markers: never repeat one.',
    `Finish with exactly one JSON object in this shape and nothing after it: ${role.format}`,
  ].join('\n');
}
