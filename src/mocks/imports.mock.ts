/**
 * Stub data for legacy project import: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar
 * picks a variant). The populated job imports two projects in one go: a zip that has landed with its inventory, and a
 * git repository still copying. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { CodeImportInventory, CodeImportJob, CodeImportReport, CursorPage } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_IMPORT_ANALYSIS, SAMPLE_IMPORT_REPORT, SAMPLE_IMPORT_SECRETS } from './imports-report.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const SAMPLE_IMPORT_INVENTORY: CodeImportInventory = {
  languages: [
    { name: 'TypeScript', files: 48, bytes: 182_400 },
    { name: 'CSS', files: 6, bytes: 12_800 },
    { name: 'HTML', files: 1, bytes: 640 },
  ],
  frameworks: [
    { name: 'React', source: 'package.json' },
    { name: 'TypeScript', source: 'package.json' },
    { name: 'Vite', source: 'package.json' },
    { name: 'Vitest', source: 'package.json' },
  ],
  manifests: ['package.json'],
  commands: [
    { kind: 'build', command: 'pnpm run build', source: 'package.json' },
    { kind: 'dev', command: 'pnpm run dev', source: 'package.json' },
    { kind: 'install', command: 'pnpm install', source: 'package.json' },
    { kind: 'test', command: 'pnpm test', source: 'package.json' },
  ],
  entryPoints: ['index.html', 'src/main.tsx'],
  size: { files: 71, bytes: 214_300, lines: 6_120 },
  git: {
    commits: 214,
    firstCommitAt: at(60 * 24 * 400),
    lastCommitAt: at(60 * 24 * 3),
    branches: 3,
    contributors: [
      { name: 'Ada Park', commits: 160 },
      { name: 'Sam Ortiz', commits: 54 },
    ],
  },
  ci: ['.github/workflows/ci.yml'],
  docker: ['Dockerfile'],
  envVarNames: [
    { name: 'API_URL', source: '.env.example' },
    { name: 'SENTRY_DSN', source: '.env.example' },
  ],
  licence: { spdx: 'MIT', files: ['LICENSE'], declared: 'MIT' },
  otherTools: [
    { tool: 'Claude Code', path: 'CLAUDE.md' },
    { tool: 'Cursor', path: '.cursor/rules/' },
  ],
};

export const SAMPLE_IMPORT_JOB: CodeImportJob = {
  id: 'import-1',
  status: 'running',
  budget: { maxFiles: 200_000, maxBytes: 8 * 1024 ** 3, deadlineSeconds: 3600 },
  items: [
    {
      id: 'import-1-a',
      name: 'storefront',
      scope: 'org',
      sourceKind: 'zip',
      sourceLabel: 'storefront.zip',
      projectId: 'project-storefront',
      phase: 'done',
      filesDone: 71,
      filesTotal: 71,
      bytesDone: 214_300,
      bytesTotal: 214_300,
      ignored: 3,
      history: 'imported',
      historyNote: null,
      error: null,
      inventory: SAMPLE_IMPORT_INVENTORY,
      secrets: SAMPLE_IMPORT_SECRETS,
      analysis: SAMPLE_IMPORT_ANALYSIS,
      reimportOf: null,
    },
    {
      id: 'import-1-b',
      name: 'billing-api',
      scope: 'org',
      sourceKind: 'git',
      sourceLabel: 'https://git.example.com/acme/billing-api.git',
      projectId: 'project-billing-api',
      phase: 'staging',
      filesDone: 412,
      filesTotal: 1_030,
      bytesDone: 3_200_000,
      bytesTotal: 9_800_000,
      ignored: 2,
      history: null,
      historyNote: null,
      error: null,
      inventory: null,
      secrets: null,
      analysis: null,
      reimportOf: null,
    },
  ],
  createdAt: at(4),
  updatedAt: at(0),
  finishedAt: null,
};

/**
 * A finished job whose one project the safety scan refused for its licences alone (2026-11-30): a GPL-3.0
 * dependency under a policy that blocks strong copyleft. Its project is kept, empty, and is offered (`importCodeProjectAnyway`). Read at `/v1/code/imports/import-licence`.
 */
export const SAMPLE_LICENCE_BLOCKED_JOB: CodeImportJob = {
  id: 'import-licence',
  status: 'failed',
  budget: { maxFiles: 200_000, maxBytes: 8 * 1024 ** 3, deadlineSeconds: 3600 },
  items: [
    {
      id: 'import-licence-a',
      name: 'overlay-app',
      scope: 'personal',
      sourceKind: 'serverPath',
      sourceLabel: '/srv/projects/overlay-app',
      projectId: 'project-overlay-app',
      phase: 'failed',
      filesDone: 0,
      filesTotal: 412,
      bytesDone: 0,
      bytesTotal: 2_400_000,
      ignored: 1,
      history: null,
      historyNote: null,
      error: {
        code: 'safety_blocked',
        message:
          "The safety scan blocked this under the safety policy (the organisation's, with the project's own licence settings): ffmpeg-static (GPL-3.0-or-later, strong-copyleft).",
        licences: ['strong-copyleft'],
      },
      inventory: null,
      secrets: null,
      analysis: null,
      reimportOf: null,
    },
  ],
  createdAt: at(12),
  updatedAt: at(10),
  finishedAt: at(10),
};

const EMPTY_PAGE: CursorPage<CodeImportJob> = { data: [], nextCursor: null, prevCursor: null };

export function createImportsMocks() {
  return {
    createCodeImport: {
      success: SAMPLE_IMPORT_JOB,
      error: apiError('validation', 'That git URL points at a private or reserved address.', 'mock-req-import', false),
    } satisfies MockMutationVariants<CodeImportJob>,
    getCodeImport: {
      populated: SAMPLE_IMPORT_JOB,
      empty: { ...SAMPLE_IMPORT_JOB, status: 'queued', items: [] },
      error: apiError('not_found', 'The import was not found.', 'mock-req-get-import', false),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<CodeImportJob>,
    listCodeImports: {
      populated: { data: [SAMPLE_IMPORT_JOB], nextCursor: null, prevCursor: null },
      empty: EMPTY_PAGE,
      error: apiError('unavailable', 'Imports are temporarily unavailable.', 'mock-req-list-imports', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<CursorPage<CodeImportJob>>,
    getCodeImportReport: {
      populated: SAMPLE_IMPORT_REPORT,
      empty: { ...SAMPLE_IMPORT_REPORT, analysis: null, live: true, sections: [] },
      error: apiError('not_found', 'The report is not ready yet.', 'mock-req-import-report', false),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<CodeImportReport>,
    decideCodeImportSection: {
      success: SAMPLE_IMPORT_REPORT,
      error: apiError('conflict', 'The section was decided already.', 'mock-req-import-decide', false),
    } satisfies MockMutationVariants<CodeImportReport>,
    reimportCodeProject: {
      success: SAMPLE_IMPORT_JOB,
      error: apiError('conflict', 'This project is being imported already.', 'mock-req-reimport', false),
    } satisfies MockMutationVariants<CodeImportJob>,
    importCodeProjectAnyway: {
      success: SAMPLE_IMPORT_JOB,
      error: apiError(
        'conflict',
        'Only a project refused for its licences alone can be imported anyway.',
        'mock-req-import-anyway',
        false,
      ),
    } satisfies MockMutationVariants<CodeImportJob>,
    // @gen:mock-variants
  };
}
