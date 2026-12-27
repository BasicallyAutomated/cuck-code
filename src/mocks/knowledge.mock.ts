/**
 * Stub data for plans and the project's knowledge (GET/POST /v1/code/sessions/:sessionId/plan[/actions], GET/POST
 * /v1/code/projects/:projectId/knowledge[/decision], POST /v1/code/projects/:projectId/init[/apply]). ALL of it
 * lives here. `populated` is a critiqued two-step plan waiting for approval and a project with one accepted invariant
 * and one proposed tripwire; `empty` has no plan and no knowledge.
 */
import { brand } from '#brand';
import { projectFolderOf } from '../lib/kebab.ts';
import type {
  CodeInitProposal,
  CodeInitResult,
  CodeKnowledge,
  CodePlan,
  CodeSessionPlan,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { AGENT_SCRIPT } from './code/script.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const PROJECT_FOLDER = projectFolderOf(brand.app);

const at = (minutes: number) => new Date(MOCK_EPOCH_MS - minutes * 60_000).toISOString();

/** Who approves and comments in the mock (the signed-in mock person). */
export const MOCK_REVIEWER = 'user-001';

/** The sections of a plan a person can comment on: its parts, then each step by id (the server's rule). */
export const planSectionsOf = (plan: CodePlan): readonly string[] => [
  'context',
  'decisions',
  'steps',
  'risks',
  ...plan.document.steps.map((step) => step.id),
];

/** The mock agent's plan scenario shows this plan's steps (./code/script.ts › planCache: one source for both). */
const [CACHE_STEP, READ_STEP] = AGENT_SCRIPT.planCache.steps;

export const SAMPLE_PLAN: CodePlan = {
  id: AGENT_SCRIPT.planCache.planId,
  sessionId: 'session-001',
  version: 1,
  status: 'critiqued',
  document: {
    title: 'Cache the price list',
    context: 'The price list is fetched on every page; it changes once a day.',
    decisions: [{ text: 'Keep the cache in memory', reason: 'one server, and a day-old price is fine' }],
    steps: [
      {
        id: CACHE_STEP.id,
        title: CACHE_STEP.title,
        files: CACHE_STEP.files.map((path) => ({ path, isNew: true })),
        reuses: ['src/lib/ttl.ts'],
        check: 'unit test: a second read within a day does not fetch',
        laneId: null,
      },
      {
        id: READ_STEP.id,
        title: READ_STEP.title,
        files: READ_STEP.files.map((path) => ({ path, isNew: false })),
        reuses: [],
        check: 'the prices page test',
        laneId: null,
      },
    ],
    risks: ['A price changed by hand during the day shows late.'],
    assumptions: ['One server process.'],
    knownUnknowns: [],
  },
  progress: { s1: 'pending', s2: 'pending' },
  problems: [],
  approvedStepIds: [],
  approvedBy: null,
  comments: [],
  deviations: [],
  path: `${PROJECT_FOLDER}/plans/plan-001.md`,
  markdown: '# Cache the price list\n\nVersion 1 · critiqued\n',
  updatedAt: at(5),
};

export const getCodeSessionPlanMock = {
  populated: { plan: SAMPLE_PLAN },
  empty: { plan: null },
  error: apiError('unavailable', 'The plan could not be read.', 'mock-req-get-code-session-plan', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<CodeSessionPlan>;

/** Closing with no open plan (the server's refusal). */
export const PLAN_CLOSE_REFUSED = apiError(
  'validation',
  'There is no open plan to close.',
  'mock-req-close-plan',
  false,
);

/** A plan stopped by a new step beyond it (the server's `record_deviation` rule, in the mock's words). */
export const planStoppedReason = (title: string): string => `a new step ("${title}") is beyond the approved plan`;

export const actOnCodeSessionPlanMutation = {
  success: { plan: { ...SAMPLE_PLAN, status: 'approved', approvedStepIds: ['s1', 's2'], approvedBy: 'user-001' } },
  error: apiError(
    'validation',
    'Only a plan the critic found no problem with can be approved.',
    'mock-req-act-plan',
    false,
  ),
} satisfies MockMutationVariants<CodeSessionPlan>;

export const SAMPLE_KNOWLEDGE: CodeKnowledge = {
  invariants: [
    {
      id: 'inv-001',
      title: 'Generated files are not edited by hand',
      why: '12 files match *.generated.*: change the generator and regenerate',
      rule: { kind: 'forbid_path', pathGlob: '**/*.generated.*' },
      severity: 'error',
      origin: 'init',
      status: 'accepted',
    },
  ],
  tripwires: [
    {
      id: 'tw-001',
      title: 'Surface server/db/CLAUDE.md when server/db is touched',
      trigger: { pathGlob: 'server/db/**', pattern: null, toolName: null },
      status: 'proposed',
      text: 'Every write goes through DbService.',
    },
  ],
  staleModules: [{ module: 'src/prices', changed: 4, total: 9 }],
  appliedAt: at(60 * 24),
};

export const getCodeKnowledgeMock = {
  populated: SAMPLE_KNOWLEDGE,
  empty: { invariants: [], tripwires: [], staleModules: [], appliedAt: null },
  error: apiError('unavailable', 'The project knowledge could not be read.', 'mock-req-get-code-knowledge', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<CodeKnowledge>;

export const decideCodeKnowledgeMutation = {
  success: SAMPLE_KNOWLEDGE,
  error: apiError('not_found', 'No such invariant or tripwire.', 'mock-req-decide-code-knowledge', false),
} satisfies MockMutationVariants<CodeKnowledge>;

export const SAMPLE_INIT: CodeInitProposal = {
  proposalId: 'init-001',
  depth: 'standard',
  items: [
    {
      id: `init:brief:${PROJECT_FOLDER}/knowledge/brief.md`,
      kind: 'brief',
      title: 'Architecture brief',
      path: `${PROJECT_FOLDER}/knowledge/brief.md`,
      content: '# Sample project\n\nA web app with a server and a client.\n',
      action: 'create',
      invariant: null,
      tripwire: null,
    },
    {
      id: 'init:invariant:generated',
      kind: 'invariant',
      title: 'Generated files are not edited by hand',
      path: null,
      content: null,
      action: 'create',
      invariant: {
        title: 'Generated files are not edited by hand',
        why: '12 files match *.generated.*',
        rule: { kind: 'forbid_path', pathGlob: '**/*.generated.*' },
        severity: 'error',
        origin: 'init',
      },
      tripwire: null,
    },
  ],
  keptFiles: ['CLAUDE.md'],
  keptTargets: [],
  commands: [
    { purpose: 'test', command: 'pnpm test', proven: true, note: null },
    { purpose: 'build', command: 'pnpm build', proven: false, note: 'exited 1' },
  ],
  explorers: [],
};

export const proposeCodeInitMutation = {
  success: SAMPLE_INIT,
  error: apiError('unavailable', 'The project sandbox is not available.', 'mock-req-propose-code-init', true),
} satisfies MockMutationVariants<CodeInitProposal>;

export const applyCodeInitMutation = {
  success: { written: [`${PROJECT_FOLDER}/knowledge/brief.md`], invariants: ['inv-002'], tripwires: [], skipped: [] },
  error: apiError('not_found', 'That proposal has expired: run /init again.', 'mock-req-apply-code-init', false),
} satisfies MockMutationVariants<CodeInitResult>;

export function createKnowledgeMocks() {
  return {
    getCodeSessionPlan: getCodeSessionPlanMock,
    actOnCodeSessionPlan: actOnCodeSessionPlanMutation,
    getCodeKnowledge: getCodeKnowledgeMock,
    decideCodeKnowledge: decideCodeKnowledgeMutation,
    proposeCodeInit: proposeCodeInitMutation,
    applyCodeInit: applyCodeInitMutation,
    // @gen:mock-variants
  };
}
