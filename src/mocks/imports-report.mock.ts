/**
 * Stub data for the import report (A2d.7): the report of the sample import's landed project, with a section of each
 * kind, and the analysis that produced it. The secret and the memory below are made up; no value is ever shown.
 */
import { brand } from '#brand';
import { projectFolderOf } from '../lib/kebab.ts';
import type { CodeImportAnalysis, CodeImportReport, CodeImportSecretFinding } from '../api/contract/index.ts';

const PROJECT_FOLDER = projectFolderOf(brand.app);

export const SAMPLE_IMPORT_SECRETS: readonly CodeImportSecretFinding[] = [
  { name: 'STRIPE_KEY', foundAt: 'config/.env:2', rule: 'env-file', status: 'stored', action: 'removed' },
  {
    name: 'GITHUB_TOKEN',
    foundAt: 'scripts/release.ts:14',
    rule: 'github-token',
    status: 'stored',
    action: 'redacted',
  },
];

export const SAMPLE_IMPORT_ANALYSIS: CodeImportAnalysis = {
  status: 'done',
  budgetUsd: 2,
  costUsd: 0.84,
  runs: [
    { role: 'architect', status: 'done', costUsd: 0.31, budgetUsd: 0.5, steps: 9, note: null },
    { role: 'instructions', status: 'done', costUsd: 0.08, budgetUsd: 0.3, steps: 3, note: null },
    { role: 'memories', status: 'done', costUsd: 0.22, budgetUsd: 0.4, steps: 7, note: null },
    { role: 'build', status: 'done', costUsd: 0.05, budgetUsd: 0.2, steps: 2, note: null },
    { role: 'tasks', status: 'done', costUsd: 0.07, budgetUsd: 0.2, steps: 3, note: null },
    { role: 'converter', status: 'stopped', costUsd: 0.11, budgetUsd: 0.4, steps: 12, note: 'Stopped: budget.steps.' },
  ],
};

/** A project imported with every AI vendor blocked on the form (A2d.3): no AI read it, and the card says why. */
export const SAMPLE_BLOCKED_ANALYSIS: CodeImportAnalysis = {
  status: 'off',
  budgetUsd: 0,
  costUsd: 0,
  runs: [],
  off: {
    cause: 'blocked',
    detail:
      'anthropic is blocked for this project. openai is blocked for this project. fireworks is blocked for this project.',
  },
};

const entry = (id: string, title: string, body: string, source: string | null = null) => ({
  id,
  title,
  body,
  source,
  change: 'new' as const,
  memory: null,
});

export const SAMPLE_IMPORT_REPORT: CodeImportReport = {
  importId: 'import-1',
  itemId: 'import-1-a',
  projectId: 'project-storefront',
  name: 'storefront',
  reimportOf: null,
  files: null,
  analysis: SAMPLE_IMPORT_ANALYSIS,
  sections: [
    {
      key: 'brief',
      decision: 'pending',
      unchanged: 0,
      note: `Accepting writes these documents into the project’s knowledge (${PROJECT_FOLDER}/knowledge).`,
      entries: [
        entry('ai:brief', 'Project brief', 'A React storefront built with Vite, talking to the billing API over REST.'),
        entry(
          `init:module_map:${PROJECT_FOLDER}/knowledge/module-map.md`,
          'Module map',
          '- `src/cart`: the cart\n- `src/api`: the client',
        ),
      ],
    },
    {
      key: 'instructions',
      decision: 'pending',
      unchanged: 0,
      note: 'Accepting writes the new instructions; the project’s own instruction files are kept as they are.',
      entries: [entry('ai:instructions', 'Project instructions', 'Run `pnpm test` before every commit.', 'CLAUDE.md')],
    },
    {
      key: 'memories',
      decision: 'pending',
      unchanged: 0,
      note: 'Accepting saves these as memories of the project (personal ones as yours only).',
      entries: [
        {
          ...entry('memory:a1', 'fact', 'Prices are stored in cents everywhere.', 'docs/decisions.md:12'),
          memory: { kind: 'fact', confidence: 0.9, personal: false },
        },
        {
          ...entry('memory:a2', 'preference', 'Prefers small pull requests.', 'notes/me.md:3'),
          memory: { kind: 'preference', confidence: 0.5, personal: true },
        },
      ],
    },
    {
      key: 'done',
      decision: 'accepted',
      unchanged: 0,
      note: 'Accepting records the definition of done in the project’s knowledge.',
      entries: [entry('ai:done', 'Definition of done', '- `pnpm test`\n- `pnpm build`')],
    },
    { key: 'tasks', decision: 'accepted', unchanged: 0, note: null, entries: [] },
    {
      key: 'secrets',
      decision: 'pending',
      unchanged: 0,
      note: 'These were moved into the project’s secrets. Dropping this section deletes them from the store.',
      entries: SAMPLE_IMPORT_SECRETS.map((secret) =>
        entry(
          `secret:${secret.name}:${secret.foundAt}`,
          secret.name,
          `${secret.rule}, ${secret.action}, ${secret.status}`,
          secret.foundAt,
        ),
      ),
    },
    { key: 'skills', decision: 'accepted', unchanged: 0, note: null, entries: [] },
    {
      key: 'hooks',
      decision: 'pending',
      unchanged: 0,
      note: 'Listed for review only: accepting switches no hook on and connects no server.',
      entries: [entry('hook:h1', 'PreToolUse', 'scripts/guard.sh', '.claude/settings.json')],
    },
  ],
  live: false,
};
