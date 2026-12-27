/**
 * Stub data for a code project's Extensions panel (skills, hooks, the tool library): ALL of its mock data lives here,
 * keyed by endpoint id. The populated set has a skill at each level, a hook made here (on) beside an imported one
 * (off and unreviewed), one hook run, a promoted tool with two versions and one candidate waiting for review.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  CodeHook,
  CodeHookList,
  CodeSkill,
  CodeSkillList,
  ExtensionGone,
  LibraryTool,
  ToolLibrary,
  WrittenToolCandidate,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();
/** Who the mock says reviewed what the person reviews in it. */
export const MOCK_REVIEWER = 'You';

const SHA = (seed: string): string => seed.repeat(64).slice(0, 64);

export const SKILL_RELEASE: CodeSkill = {
  id: 'skill-release',
  level: 'project',
  name: 'release-notes',
  description: 'Writes the release notes from the merged commits. Use when asked for a changelog.',
  body: 'Read the commits since $ARGUMENTS, group them by area and write the notes in CHANGELOG.md.',
  argumentHint: '[version]',
  allowedTools: ['read_file', 'grep'],
  disableModelInvocation: false,
  userInvocable: true,
  version: 3,
  source: 'manual',
  updatedAt: at(90),
};

const SKILL_REVIEW: CodeSkill = {
  ...SKILL_RELEASE,
  id: 'skill-review',
  level: 'org',
  name: 'security-review',
  description: 'Reviews a change for secrets, injection and unsafe defaults. Use before merging anything public.',
  body: 'Check the diff for secrets, injection and unsafe defaults, then list each finding with its file.',
  argumentHint: null,
  allowedTools: [],
  version: 1,
  updatedAt: at(60 * 24 * 5),
};

const SKILL_TIDY: CodeSkill = {
  ...SKILL_RELEASE,
  id: 'skill-tidy',
  level: 'personal',
  name: 'tidy',
  description: 'Formats and lints what I changed. Only when I ask.',
  body: 'Run the formatter and the linter on the files changed in this session.',
  argumentHint: null,
  allowedTools: [],
  disableModelInvocation: true,
  version: 1,
  updatedAt: at(60 * 24),
};

export const HOOK_FORMAT: CodeHook = {
  id: 'hook-format',
  event: 'PostToolUse',
  matcher: 'write_file|edit_file',
  command: 'npx prettier --write "$(jq -r .tool_input.path)"',
  timeoutMs: 30_000,
  required: false,
  enabled: true,
  source: 'manual',
  importedFrom: null,
  reviewedBy: 'Ada Lovelace',
  reviewedAt: at(120),
  commandSha256: SHA('a1'),
  updatedAt: at(120),
};

export const HOOK_IMPORTED: CodeHook = {
  id: 'hook-imported',
  event: 'PreToolUse',
  matcher: 'run_command',
  command: './scripts/guard-commands.sh',
  timeoutMs: 10_000,
  required: true,
  enabled: false,
  source: 'import',
  importedFrom: '.claude/settings.json',
  reviewedBy: null,
  reviewedAt: null,
  commandSha256: SHA('b2'),
  updatedAt: at(30),
};

export const CANDIDATE: WrittenToolCandidate = {
  sessionId: 'session-1',
  name: 'parse_junit',
  description: 'Reads a JUnit XML report and answers the failing tests with their messages.',
  language: 'node',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  script: "import { readFileSync } from 'node:fs';\nconst { path } = JSON.parse(readFileSync(0, 'utf8'));\n",
  scriptSha256: SHA('c3'),
};

const LIB_V2: LibraryTool = {
  id: 'tool-csv-2',
  scope: 'project',
  name: 'csv_summary',
  version: 2,
  description: 'Counts the rows and columns of a CSV file and names its header.',
  language: 'python',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  script: 'import csv, json, sys\n',
  scriptSha256: SHA('d4'),
  reviewedBy: 'Ada Lovelace',
  reviewNote: 'Read the script; ran it on two sample files in the sandbox.',
  promotedFromSession: 'session-0',
  createdAt: at(60 * 3),
};

const LIB_V1: LibraryTool = {
  ...LIB_V2,
  id: 'tool-csv-1',
  version: 1,
  scriptSha256: SHA('e5'),
  createdAt: at(60 * 24 * 2),
};

const gone = (id: string): ExtensionGone => ({ id, deleted: true });

export function createExtensionsMocks() {
  return {
    listCodeSkills: {
      populated: {
        skills: [SKILL_RELEASE, SKILL_REVIEW, SKILL_TIDY],
        shadowed: [],
        canWrite: { project: true, org: false, personal: true },
      },
      empty: { skills: [], shadowed: [], canWrite: { project: true, org: false, personal: true } },
      error: apiError('unavailable', 'Skills are temporarily unavailable.', 'mock-req-skills', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeSkillList>,
    saveCodeSkill: {
      success: SKILL_RELEASE,
      error: apiError('forbidden', "Missing the 'org.manage' permission.", 'mock-req-save-skill', false),
    } satisfies MockMutationVariants<CodeSkill>,
    importCodeSkill: {
      success: { ...SKILL_RELEASE, source: 'import' },
      error: apiError(
        'validation',
        'SKILL.md must start with a --- front-matter block.',
        'mock-req-import-skill',
        false,
      ),
    } satisfies MockMutationVariants<CodeSkill>,
    deleteCodeSkill: {
      success: gone(SKILL_RELEASE.id),
      error: apiError('not_found', 'The skill was not found.', 'mock-req-delete-skill', false),
    } satisfies MockMutationVariants<ExtensionGone>,
    listCodeHooks: {
      populated: {
        hooks: [HOOK_FORMAT, HOOK_IMPORTED],
        runs: [
          {
            hookId: HOOK_FORMAT.id,
            event: 'PostToolUse',
            sessionId: 'session-1',
            verdict: { decision: 'continue', reason: null, context: null },
            outcome: 'ran',
            durationMs: 412,
            at: at(10),
          },
        ],
        canManage: true,
      },
      empty: { hooks: [], runs: [], canManage: true },
      error: apiError('unavailable', 'Hooks are temporarily unavailable.', 'mock-req-hooks', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeHookList>,
    createCodeHook: {
      success: HOOK_FORMAT,
      error: apiError('validation', 'A matcher takes tool names, folders and * only.', 'mock-req-create-hook', false),
    } satisfies MockMutationVariants<CodeHook>,
    updateCodeHook: {
      success: HOOK_FORMAT,
      error: apiError('conflict', 'Review this hook before you turn it on.', 'mock-req-update-hook', false),
    } satisfies MockMutationVariants<CodeHook>,
    reviewCodeHook: {
      success: { ...HOOK_IMPORTED, enabled: true, reviewedBy: 'Ada Lovelace', reviewedAt: at(0) },
      error: apiError('conflict', 'The command changed since you read it.', 'mock-req-review-hook', false),
    } satisfies MockMutationVariants<CodeHook>,
    importCodeHooks: {
      success: { hooks: [HOOK_FORMAT, HOOK_IMPORTED], runs: [], canManage: true },
      error: apiError('validation', 'The settings have no hooks block.', 'mock-req-import-hooks', false),
    } satisfies MockMutationVariants<CodeHookList>,
    deleteCodeHook: {
      success: gone(HOOK_FORMAT.id),
      error: apiError('not_found', 'The hook was not found.', 'mock-req-delete-hook', false),
    } satisfies MockMutationVariants<ExtensionGone>,
    getToolLibrary: {
      populated: { tools: [LIB_V2, LIB_V1], candidates: [CANDIDATE], canPromote: { project: true, org: false } },
      empty: { tools: [], candidates: [], canPromote: { project: true, org: false } },
      error: apiError('unavailable', 'The tool library is temporarily unavailable.', 'mock-req-tools', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ToolLibrary>,
    promoteWrittenTool: {
      success: { ...LIB_V2, id: 'tool-junit-1', name: CANDIDATE.name, version: 1, createdAt: at(0) },
      error: apiError('conflict', 'The tool changed since you reviewed it.', 'mock-req-promote', false),
    } satisfies MockMutationVariants<LibraryTool>,
  };
}
