/**
 * Stub data for workflows (GET/POST /v1/code/projects/:projectId/workflows[/…], GET /v1/code/workflow-library). ALL of
 * it lives here. `populated` is one project with a two-version `fix-tests` workflow (its last run stopped at the
 * repeat-until loop's max, one step served from the cache) and an org library entry; `empty` has none. Since A4g.11,
 * A4g.12, A4g.4 and A4g.5: how the workflow works (checked against its script: one flag), its kit, a placement policy
 * and two harnesses (one active, one an agent's proposal waiting for a person).
 */
import type {
  CodeHarness,
  CodeHarnessList,
  CodeHarnessSpec,
  CodeHarnessTaskSetup,
  CodePlacementPolicy,
  CodePlacementPolicyList,
  CodeWorkflowDiff,
  CodeWorkflowKitView,
  CodeWorkflowLibrarySearch,
  CodeWorkflow,
  CodeWorkflowLibrary,
  CodeWorkflowLibraryEntry,
  CodeWorkflowList,
  CodeWorkflowRun,
  CodeWorkflowSource,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutes: number) => new Date(MOCK_EPOCH_MS - minutes * 60_000).toISOString();
const SHA_1 = 'a'.repeat(64);
const SHA_2 = 'b'.repeat(64);

export const SAMPLE_WORKFLOW_SOURCE = `export default async function (wf) {
  return wf.repeatUntil('fix', { max: 3, until: (check) => check.ok }, async (round, w) => {
    await w.agent('patch', { prompt: 'Make the failing test pass (round ' + round + ')', tier: 'standard' });
    return w.verify('tests', 'node --test');
  });
}
`;

/** How the sample workflow works, in its author's words (one step it names, `lint`, is not in the script). */
export const SAMPLE_HOW = {
  summary: 'Patches the code, then runs the tests, until they pass or three rounds are spent.',
  steps: [
    { id: 'patch', says: 'An agent step at the standard tier makes the failing test pass.' },
    { id: 'tests', says: 'The project’s tests, in the sandbox.' },
    { id: 'lint', says: 'The linter.' },
  ],
  fansOut: [],
  waitsOn: [],
  changes: 'Source files under src/.',
  machines: 'The linux-ci policy: checks on the CI runner.',
} as const;

export const SAMPLE_KIT: CodeWorkflowKitView = {
  version: 1,
  sha: 'c'.repeat(64),
  status: 'proven',
  reason: null,
  files: ['fixtures/a.txt', 'golden/a.txt', 'subject.mjs', 'check.mjs'],
  subject: 'subject.mjs',
  check: 'check.mjs',
  planted: 7,
  caught: 7,
  surviving: [],
  note: 'A kit for the rename job: two fixtures and their goldens',
  createdAt: at(50),
};

export const SAMPLE_WORKFLOW_RUN: CodeWorkflowRun = {
  id: 'wf-run-001',
  workflowId: 'wf-001',
  version: 2,
  status: 'done',
  refusal: null,
  error: null,
  steps: [
    { key: 'fix#0/patch', kind: 'agent', tier: 'standard', outcome: 'cached', ms: 2 },
    { key: 'fix#0/tests', kind: 'verify', tier: null, outcome: 'ran', ms: 4100 },
    { key: 'fix#1/patch', kind: 'agent', tier: 'standard', outcome: 'ran', ms: 21_000 },
    { key: 'fix#1/tests', kind: 'verify', tier: null, outcome: 'ran', ms: 3900 },
    { key: 'fix#2/patch', kind: 'agent', tier: 'standard', outcome: 'ran', ms: 18_400 },
    { key: 'fix#2/tests', kind: 'verify', tier: null, outcome: 'ran', ms: 4000 },
  ],
  loops: [{ loop: 'repeat-until', id: 'fix', rounds: 3, max: 3, stopped: 'max-rounds', stuck: false }],
  questions: [],
  result: '{"rounds":3,"stopped":"max-rounds"}',
  startedAt: at(30),
  finishedAt: at(29),
};

export const SAMPLE_WORKFLOW: CodeWorkflow = {
  id: 'wf-001',
  projectId: 'proj-001',
  name: 'fix-tests',
  description: 'Patch until the tests pass, at most three rounds.',
  latestVersion: 2,
  versions: [
    {
      version: 2,
      sha: SHA_2,
      bytes: SAMPLE_WORKFLOW_SOURCE.length,
      note: 'Three rounds: two were not enough for the flaky suite',
      createdBy: 'Mock Person',
      createdAt: at(40),
      how: SAMPLE_HOW,
      flags: [
        { code: 'unknown-step', id: 'lint', detail: 'the description names lint, which the script does not have' },
      ],
      chain: { calls: [], outputs: [], waitsOn: [] },
      placement: 'linux-ci',
    },
    { version: 1, sha: SHA_1, bytes: 180, note: '', createdBy: 'Mock Person', createdAt: at(120) },
  ],
  promotions: [{ scope: 'org', version: 1 }],
  lastRun: SAMPLE_WORKFLOW_RUN,
  updatedAt: at(40),
  forkedFrom: {
    kind: 'library',
    name: 'fix-tests',
    version: 1,
    sha: SHA_1,
    libraryEntryId: 'wf-lib-001',
    projectId: 'proj-001',
    workflowId: 'wf-001',
  },
  kit: SAMPLE_KIT,
};

export const SAMPLE_DIFF: CodeWorkflowDiff = {
  workflowId: 'wf-001',
  from: { label: 'parent', name: 'fix-tests', version: 1, sha: SHA_1 },
  to: { version: 2, sha: SHA_2 },
  lines: [
    { op: 'same', text: 'export default async function (wf) {' },
    { op: 'del', text: "  return wf.repeatUntil('fix', { max: 2, until: (check) => check.ok }, async (round, w) => {" },
    { op: 'add', text: "  return wf.repeatUntil('fix', { max: 3, until: (check) => check.ok }, async (round, w) => {" },
    { op: 'same', text: '}' },
  ],
  added: 1,
  removed: 1,
};

export const SAMPLE_POLICY: CodePlacementPolicy = {
  name: 'linux-ci',
  version: 2,
  rules: [{ kind: 'verify', steps: ['tests'], machine: 'ci-runner-1' }],
  fallback: null,
  note: 'The tests moved to the CI runner; passes stay on the project’s own',
  createdBy: 'Mock Person',
  createdAt: at(45),
  usedBy: ['fix-tests'],
};

export const SAMPLE_HARNESS_SPEC: CodeHarnessSpec = {
  instructions: 'Fix the one failing test. Change the code, never the test.',
  roles: [{ name: 'fixer', instructions: 'Read the failure first, then the code it names.' }],
  tools: { allow: ['fs.*', 'test.run', 'git.diff'], deny: ['fs.delete'] },
  tiers: { allowed: ['fast', 'standard'], default: 'standard' },
  mode: { default: 'acceptEdits', max: 'acceptEdits' },
  hooks: [],
  verifier: [{ id: 'tests', command: 'node --test' }],
  loop: { maxRounds: 3, convergence: 'two-quiet' },
  budget: { maxCostUsd: 2, maxWallMinutes: 30, maxAgentSteps: 20, maxFrontierSteps: 0 },
  done: { definitionVersion: null, criteria: ['The failing test passes', 'No other test fails'] },
};

export const SAMPLE_HARNESS: CodeHarness = {
  id: 'harness-001',
  name: 'fix-a-test',
  version: 1,
  status: 'active',
  spec: SAMPLE_HARNESS_SPEC,
  note: 'First version: fix one failing test at the standard tier',
  proposedByAgent: false,
  proposedSessionId: null,
  createdBy: 'Mock Person',
  createdAt: at(60),
  decidedBy: 'Mock Person',
  decidedAt: at(60),
  decisionNote: null,
};

export const SAMPLE_HARNESS_PROPOSAL: CodeHarness = {
  ...SAMPLE_HARNESS,
  id: 'harness-002',
  version: 2,
  status: 'proposed',
  spec: { ...SAMPLE_HARNESS_SPEC, loop: { maxRounds: 5, convergence: 'two-quiet' } },
  note: 'Five rounds: three ran out twice on the flaky suite',
  proposedByAgent: true,
  proposedSessionId: 'sess-001',
  createdAt: at(20),
  decidedBy: null,
  decidedAt: null,
};

export const SAMPLE_LIBRARY_ENTRY: CodeWorkflowLibraryEntry = {
  id: 'wf-lib-001',
  scope: 'org',
  name: 'fix-tests',
  description: 'Patch until the tests pass, at most three rounds.',
  version: 1,
  sha: SHA_1,
  fromProjectId: 'proj-001',
  promotedBy: 'Mock Person',
  promotedAt: at(100),
};

const loading = { delayMs: 60_000 };

export const searchCodeWorkflowLibraryMock = {
  populated: {
    entries: [SAMPLE_LIBRARY_ENTRY],
    workflows: [
      {
        projectId: 'proj-001',
        workflowId: 'wf-001',
        name: 'fix-tests',
        description: 'Patch until the tests pass, at most three rounds.',
        latestVersion: 2,
        forkedFrom: null,
      },
    ],
  },
  empty: { entries: [], workflows: [] },
  error: apiError('unavailable', 'The library could not be searched.', 'mock-req-search-code-workflow-library', true),
  loading,
} satisfies MockVariants<CodeWorkflowLibrarySearch>;

export const getCodeWorkflowDiffMock = {
  populated: SAMPLE_DIFF,
  empty: { ...SAMPLE_DIFF, lines: [], added: 0, removed: 0 },
  error: apiError('not_found', 'This workflow was not forked.', 'mock-req-get-code-workflow-diff', false),
  loading,
} satisfies MockVariants<CodeWorkflowDiff>;

export const listCodePlacementPoliciesMock = {
  populated: { policies: [SAMPLE_POLICY] },
  empty: { policies: [] },
  error: apiError('unavailable', 'The placement policies could not be loaded.', 'mock-req-list-placement', true),
  loading,
} satisfies MockVariants<CodePlacementPolicyList>;

export const listCodeHarnessesMock = {
  populated: { harnesses: [SAMPLE_HARNESS_PROPOSAL, SAMPLE_HARNESS], canWork: true },
  empty: { harnesses: [], canWork: true },
  error: apiError('unavailable', 'The harnesses could not be loaded.', 'mock-req-list-code-harnesses', true),
  loading,
} satisfies MockVariants<CodeHarnessList>;

export const forkCodeWorkflowMutation = {
  success: SAMPLE_WORKFLOW,
  error: apiError(
    'conflict',
    'This project already has a workflow by that name.',
    'mock-req-fork-code-workflow',
    false,
  ),
} satisfies MockMutationVariants<CodeWorkflow>;

export const saveCodeWorkflowKitMutation = {
  success: SAMPLE_KIT,
  error: apiError('validation', 'The check is not one of the kit’s files.', 'mock-req-save-code-workflow-kit', false),
} satisfies MockMutationVariants<CodeWorkflowKitView>;

export const saveCodePlacementPolicyMutation = {
  success: SAMPLE_POLICY,
  error: apiError('validation', 'No machine by that name runs sandboxes here.', 'mock-req-save-placement', false),
} satisfies MockMutationVariants<CodePlacementPolicy>;

export const saveCodeHarnessMutation = {
  success: SAMPLE_HARNESS,
  error: apiError(
    'validation',
    'Say what changed and why: a new version needs a note.',
    'mock-req-save-harness',
    false,
  ),
} satisfies MockMutationVariants<CodeHarness>;

export const proposeCodeHarnessMutation = {
  success: SAMPLE_HARNESS_PROPOSAL,
  error: apiError(
    'validation',
    'Say what changed and why: a new version needs a note.',
    'mock-req-propose-harness',
    false,
  ),
} satisfies MockMutationVariants<CodeHarness>;

export const decideCodeHarnessMutation = {
  success: { ...SAMPLE_HARNESS_PROPOSAL, status: 'active' },
  error: apiError('conflict', 'Only a proposed harness can be accepted or rejected.', 'mock-req-decide-harness', false),
} satisfies MockMutationVariants<CodeHarness>;

export const SAMPLE_TASK_SETUP: CodeHarnessTaskSetup = {
  harness: { name: SAMPLE_HARNESS.name, version: SAMPLE_HARNESS.version },
  instructions: `${SAMPLE_HARNESS_SPEC.instructions}\n\nfixer: Read the failure first, then the code it names.`,
  tools: ['fs.read', 'test.run'],
  withheld: ['shell.run'],
  mode: 'acceptEdits',
  modeLowered: true,
  tier: 'standard',
  allowedTiers: SAMPLE_HARNESS_SPEC.tiers.allowed,
  budget: SAMPLE_HARNESS_SPEC.budget,
  hooks: SAMPLE_HARNESS_SPEC.hooks,
  verifier: SAMPLE_HARNESS_SPEC.verifier,
  loop: SAMPLE_HARNESS_SPEC.loop,
  done: SAMPLE_HARNESS_SPEC.done,
};

export const getCodeHarnessTaskSetupMutation = {
  success: SAMPLE_TASK_SETUP,
  error: apiError('not_found', 'A harness by that name was not found.', 'mock-req-harness-task-setup', false),
} satisfies MockMutationVariants<CodeHarnessTaskSetup>;

/** Who the mock says saved and promoted a workflow. */
export const MOCK_WORKFLOW_AUTHOR = 'Mock Person';
/** What a saved script must contain (the server's check: a default export). */
export const WORKFLOW_DEFAULT_EXPORT = 'export default';

/** A workflow id the project does not hold (the server answers not_found). */
export const WORKFLOW_NOT_FOUND = apiError(
  'not_found',
  'That workflow was not found.',
  'mock-req-code-workflow',
  false,
);

export const listCodeWorkflowsMock = {
  populated: { workflows: [SAMPLE_WORKFLOW], canWork: true },
  empty: { workflows: [], canWork: true },
  error: apiError('unavailable', 'The workflows could not be loaded.', 'mock-req-list-code-workflows', true),
  loading,
} satisfies MockVariants<CodeWorkflowList>;

export const getCodeWorkflowSourceMock = {
  populated: { workflowId: 'wf-001', version: 2, source: SAMPLE_WORKFLOW_SOURCE },
  empty: { workflowId: 'wf-001', version: 1, source: '' },
  error: apiError('not_found', 'That version was not found.', 'mock-req-get-code-workflow-source', false),
  loading,
} satisfies MockVariants<CodeWorkflowSource>;

export const getCodeWorkflowLibraryMock = {
  populated: { entries: [SAMPLE_LIBRARY_ENTRY] },
  empty: { entries: [] },
  error: apiError('unavailable', 'The library could not be loaded.', 'mock-req-get-code-workflow-library', true),
  loading,
} satisfies MockVariants<CodeWorkflowLibrary>;

export const saveCodeWorkflowMutation = {
  success: SAMPLE_WORKFLOW,
  error: apiError('validation', 'A workflow exports a default async function.', 'mock-req-save-code-workflow', false),
} satisfies MockMutationVariants<CodeWorkflow>;

export const promoteCodeWorkflowMutation = {
  success: SAMPLE_LIBRARY_ENTRY,
  error: apiError('forbidden', 'Promoting isn’t available from here.', 'mock-req-promote-code-workflow', false),
} satisfies MockMutationVariants<CodeWorkflowLibraryEntry>;

export const runCodeWorkflowMutation = {
  success: SAMPLE_WORKFLOW_RUN,
  error: apiError('unavailable', 'The project sandbox is not available.', 'mock-req-run-code-workflow', true),
} satisfies MockMutationVariants<CodeWorkflowRun>;

export const answerCodeWorkflowMutation = {
  success: SAMPLE_WORKFLOW,
  error: apiError('not_found', 'No question is waiting on that step.', 'mock-req-answer-code-workflow', false),
} satisfies MockMutationVariants<CodeWorkflow>;

export function createWorkflowsMocks() {
  return {
    listCodeWorkflows: listCodeWorkflowsMock,
    saveCodeWorkflow: saveCodeWorkflowMutation,
    getCodeWorkflowSource: getCodeWorkflowSourceMock,
    promoteCodeWorkflow: promoteCodeWorkflowMutation,
    runCodeWorkflow: runCodeWorkflowMutation,
    answerCodeWorkflow: answerCodeWorkflowMutation,
    getCodeWorkflowLibrary: getCodeWorkflowLibraryMock,
    searchCodeWorkflowLibrary: searchCodeWorkflowLibraryMock,
    forkCodeWorkflow: forkCodeWorkflowMutation,
    getCodeWorkflowDiff: getCodeWorkflowDiffMock,
    saveCodeWorkflowKit: saveCodeWorkflowKitMutation,
    listCodePlacementPolicies: listCodePlacementPoliciesMock,
    saveCodePlacementPolicy: saveCodePlacementPolicyMutation,
    listCodeHarnesses: listCodeHarnessesMock,
    saveCodeHarness: saveCodeHarnessMutation,
    proposeCodeHarness: proposeCodeHarnessMutation,
    decideCodeHarness: decideCodeHarnessMutation,
    getCodeHarnessTaskSetup: getCodeHarnessTaskSetupMutation,
    // @gen:mock-variants
  };
}
