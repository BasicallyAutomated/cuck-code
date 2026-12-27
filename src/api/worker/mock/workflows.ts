/**
 * Workflows' mock fragment (src/mocks/workflows.mock.ts), kept in memory for the session with the server's rules in
 * miniature: a save with a changed script is the next version (an unchanged one changes nothing), a promotion copies
 * a version into a library, a run answers the sample run for the version asked, and an answer clears its question.
 * Nothing runs a script here: the mock never executes code. Since A4g.11: a new version without a change note is
 * refused, a fork records its parent, the library search matches words; placement policies are versioned; a kit is
 * answered as proven (nothing is mutation-tested here); a harness a person saves is active and one an agent proposes
 * waits for a decision.
 */
import type {
  CodeHarness,
  CodePlacementPolicy,
  CodeWorkflow,
  CodeWorkflowLibraryEntry,
  workflowsApi,
} from '../../contract/index.ts';
import { DIFF_AGAINST_PARENT } from '../../contract/workflows.ts';
import { ApiFailure } from '../../errors.ts';
import { logParamsOf } from '../backend.ts';
import {
  SAMPLE_DIFF,
  SAMPLE_HARNESS,
  SAMPLE_HARNESS_PROPOSAL,
  SAMPLE_KIT,
  SAMPLE_POLICY,
  SAMPLE_TASK_SETUP,
  SAMPLE_LIBRARY_ENTRY,
  SAMPLE_WORKFLOW,
  SAMPLE_WORKFLOW_RUN,
  SAMPLE_WORKFLOW_SOURCE,
  MOCK_WORKFLOW_AUTHOR,
  WORKFLOW_DEFAULT_EXPORT,
  WORKFLOW_NOT_FOUND,
  createWorkflowsMocks,
} from '../../../mocks/workflows.mock.ts';
import { codeApi } from '../../contract/code.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The server's rule for a change note, in miniature: at least three words. */
const hasNote = (note: string): boolean =>
  note
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '').length >= 3;

/** A stand-in digest: the mock only needs a different one per different script. */
function fakeSha(source: string): string {
  let hash = 0;
  for (const char of source) hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0').repeat(8);
}

export const createWorkflowsMock: MockFeature<typeof workflowsApi> = (mock) => {
  const data = mock.data.endpoints;
  let workflows: CodeWorkflow[] = [SAMPLE_WORKFLOW];
  const sources = new Map<string, string>([[`${SAMPLE_WORKFLOW.id}@2`, SAMPLE_WORKFLOW_SOURCE]]);
  let library: CodeWorkflowLibraryEntry[] = [SAMPLE_LIBRARY_ENTRY];
  let policies: CodePlacementPolicy[] = [SAMPLE_POLICY];
  let harnesses: CodeHarness[] = [SAMPLE_HARNESS_PROPOSAL, SAMPLE_HARNESS];
  /** An unknown code project answers not_found, like the server (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const find = (projectId: string, workflowId: string): CodeWorkflow => {
    projectOf(projectId);
    const found = workflows.find((workflow) => workflow.id === workflowId);
    if (found === undefined) throw new ApiFailure(WORKFLOW_NOT_FOUND.error);
    return found;
  };
  return {
    listCodeWorkflows: ({ path }, ctx) =>
      mock.query('listCodeWorkflows', path.projectId, logParamsOf({ path }), ctx, data.listCodeWorkflows, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty'
          ? data.listCodeWorkflows.empty
          : { workflows: workflows.map((workflow) => ({ ...workflow, projectId: path.projectId })), canWork: true };
      }),
    saveCodeWorkflow: ({ path, body }, ctx) =>
      mock.mutation(
        'saveCodeWorkflow',
        { projectId: path.projectId, name: body.name },
        ctx,
        data.saveCodeWorkflow,
        () => {
          projectOf(path.projectId);
          if (!body.source.includes(WORKFLOW_DEFAULT_EXPORT)) throw new ApiFailure(data.saveCodeWorkflow.error.error);
          const sha = fakeSha(body.source);
          const existing = workflows.find((workflow) => workflow.name === body.name);
          if (existing?.versions[0]?.sha === sha) return existing;
          if (!hasNote(body.note)) throw new ApiFailure(data.saveCodeWorkflow.error.error);
          const version = (existing?.latestVersion ?? 0) + 1;
          const id = existing?.id ?? mock.newId();
          const next: CodeWorkflow = {
            id,
            projectId: path.projectId,
            name: body.name,
            description: body.description,
            latestVersion: version,
            versions: [
              {
                version,
                sha,
                bytes: body.source.length,
                note: body.note,
                createdBy: MOCK_WORKFLOW_AUTHOR,
                createdAt: mock.iso(),
                how: body.how,
                flags: [],
                chain: body.chain,
                placement: body.placement ?? null,
              },
              ...(existing?.versions ?? []),
            ],
            promotions: existing?.promotions ?? [],
            lastRun: existing?.lastRun ?? null,
            updatedAt: mock.iso(),
          };
          sources.set(`${id}@${String(version)}`, body.source);
          workflows = [next, ...workflows.filter((workflow) => workflow.id !== id)];
          return next;
        },
      ),
    getCodeWorkflowSource: ({ path }, ctx) =>
      mock.query(
        'getCodeWorkflowSource',
        path.workflowId,
        logParamsOf({ path }),
        ctx,
        data.getCodeWorkflowSource,
        (mode) => {
          if (mode === 'empty') return data.getCodeWorkflowSource.empty;
          const source = sources.get(`${path.workflowId}@${path.version}`);
          if (source === undefined) throw new ApiFailure(data.getCodeWorkflowSource.error.error);
          return { workflowId: path.workflowId, version: Number(path.version), source };
        },
      ),
    promoteCodeWorkflow: ({ path, body }, ctx) =>
      mock.mutation('promoteCodeWorkflow', { ...path, scope: body.scope }, ctx, data.promoteCodeWorkflow, () => {
        const workflow = find(path.projectId, path.workflowId);
        const version = workflow.versions.find((entry) => entry.version === body.version);
        if (version === undefined) throw new ApiFailure(data.promoteCodeWorkflow.error.error);
        const entry: CodeWorkflowLibraryEntry = {
          id: mock.newId(),
          scope: body.scope,
          name: workflow.name,
          description: workflow.description,
          version: version.version,
          sha: version.sha,
          fromProjectId: path.projectId,
          promotedBy: MOCK_WORKFLOW_AUTHOR,
          promotedAt: mock.iso(),
        };
        library = [entry, ...library.filter((item) => !(item.scope === body.scope && item.name === workflow.name))];
        workflows = workflows.map((item) =>
          item.id === workflow.id
            ? {
                ...item,
                promotions: [
                  ...item.promotions.filter((promotion) => promotion.scope !== body.scope),
                  { scope: body.scope, version: body.version },
                ],
              }
            : item,
        );
        return entry;
      }),
    runCodeWorkflow: ({ path, body }, ctx) =>
      mock.mutation('runCodeWorkflow', path, ctx, data.runCodeWorkflow, () => {
        const workflow = find(path.projectId, path.workflowId);
        const run = {
          ...SAMPLE_WORKFLOW_RUN,
          id: mock.newId(),
          workflowId: workflow.id,
          version: body.version ?? workflow.latestVersion,
          startedAt: mock.iso(),
          finishedAt: mock.iso(),
        };
        workflows = workflows.map((item) => (item.id === workflow.id ? { ...item, lastRun: run } : item));
        return run;
      }),
    answerCodeWorkflow: ({ path, body }, ctx) =>
      mock.mutation('answerCodeWorkflow', path, ctx, data.answerCodeWorkflow, () => {
        const workflow = find(path.projectId, path.workflowId);
        const run = workflow.lastRun;
        if (!run?.questions.some((question) => question.stepKey === body.stepKey)) {
          throw new ApiFailure(data.answerCodeWorkflow.error.error);
        }
        const next = {
          ...workflow,
          lastRun: { ...run, questions: run.questions.filter((question) => question.stepKey !== body.stepKey) },
        };
        workflows = workflows.map((item) => (item.id === workflow.id ? next : item));
        return next;
      }),
    getCodeWorkflowLibrary: (_params, ctx) =>
      mock.query('getCodeWorkflowLibrary', undefined, {}, ctx, data.getCodeWorkflowLibrary, (mode) =>
        mode === 'empty' ? data.getCodeWorkflowLibrary.empty : { entries: library },
      ),
    searchCodeWorkflowLibrary: ({ query }, ctx) =>
      mock.query(
        'searchCodeWorkflowLibrary',
        query.q,
        logParamsOf({ query }),
        ctx,
        data.searchCodeWorkflowLibrary,
        (mode) => {
          if (mode === 'empty') return data.searchCodeWorkflowLibrary.empty;
          const words = (query.q ?? '')
            .toLowerCase()
            .split(/\s+/)
            .filter((word) => word !== '');
          const hit = (...texts: readonly string[]) =>
            words.every((word) => texts.join(' ').toLowerCase().includes(word));
          return {
            entries: library.filter((entry) => hit(entry.name, entry.description)),
            workflows:
              query.projectId === undefined
                ? []
                : workflows
                    .filter((workflow) => hit(workflow.name, workflow.description))
                    .map((workflow) => ({
                      projectId: query.projectId ?? workflow.projectId,
                      workflowId: workflow.id,
                      name: workflow.name,
                      description: workflow.description,
                      latestVersion: workflow.latestVersion,
                      forkedFrom: workflow.forkedFrom ?? null,
                    })),
          };
        },
      ),
    forkCodeWorkflow: ({ path, body }, ctx) =>
      mock.mutation(
        'forkCodeWorkflow',
        { projectId: path.projectId, name: body.name },
        ctx,
        data.forkCodeWorkflow,
        () => {
          projectOf(path.projectId);
          if (!hasNote(body.note) || workflows.some((workflow) => workflow.name === body.name))
            throw new ApiFailure(data.forkCodeWorkflow.error.error);
          const from = body.from;
          const entry = from.kind === 'library' ? library.find((item) => item.id === from.entryId) : undefined;
          const parentWorkflow =
            from.kind === 'workflow' ? workflows.find((workflow) => workflow.id === from.workflowId) : undefined;
          const name = entry?.name ?? parentWorkflow?.name;
          const sha = entry?.sha ?? parentWorkflow?.versions[0]?.sha;
          const version = entry?.version ?? parentWorkflow?.latestVersion;
          if (name === undefined || sha === undefined || version === undefined)
            throw new ApiFailure(WORKFLOW_NOT_FOUND.error);
          const id = mock.newId();
          const fork: CodeWorkflow = {
            id,
            projectId: path.projectId,
            name: body.name,
            description: entry?.description ?? parentWorkflow?.description ?? '',
            latestVersion: 1,
            versions: [
              {
                version: 1,
                sha,
                bytes: SAMPLE_WORKFLOW_SOURCE.length,
                note: body.note,
                createdBy: MOCK_WORKFLOW_AUTHOR,
                createdAt: mock.iso(),
              },
            ],
            promotions: [],
            lastRun: null,
            updatedAt: mock.iso(),
            forkedFrom: {
              kind: from.kind,
              name,
              version,
              sha,
              libraryEntryId: entry?.id ?? null,
              projectId: entry?.fromProjectId ?? parentWorkflow?.projectId ?? null,
              workflowId: parentWorkflow?.id ?? null,
            },
            kit: null,
          };
          sources.set(`${id}@1`, SAMPLE_WORKFLOW_SOURCE);
          workflows = [fork, ...workflows];
          return fork;
        },
      ),
    getCodeWorkflowDiff: ({ path }, ctx) =>
      mock.query(
        'getCodeWorkflowDiff',
        path.workflowId,
        logParamsOf({ path }),
        ctx,
        data.getCodeWorkflowDiff,
        (mode) => {
          if (mode === 'empty') return data.getCodeWorkflowDiff.empty;
          const workflow = find(path.projectId, path.workflowId);
          if (path.against === DIFF_AGAINST_PARENT && (workflow.forkedFrom ?? null) === null)
            throw new ApiFailure(data.getCodeWorkflowDiff.error.error);
          return { ...SAMPLE_DIFF, workflowId: workflow.id };
        },
      ),
    saveCodeWorkflowKit: ({ path, body }, ctx) =>
      mock.mutation('saveCodeWorkflowKit', path, ctx, data.saveCodeWorkflowKit, () => {
        const workflow = find(path.projectId, path.workflowId);
        const files = body.files.map((file) => file.path);
        if (!files.includes(body.subject) || !files.includes(body.check) || !hasNote(body.note))
          throw new ApiFailure(data.saveCodeWorkflowKit.error.error);
        const kit = {
          ...SAMPLE_KIT,
          version: (workflow.kit?.version ?? 0) + 1,
          files,
          subject: body.subject,
          check: body.check,
          planted: body.planted.length,
          caught: body.planted.length,
          note: body.note,
          createdAt: mock.iso(),
        };
        workflows = workflows.map((item) => (item.id === workflow.id ? { ...item, kit } : item));
        return kit;
      }),
    listCodePlacementPolicies: ({ path }, ctx) =>
      mock.query(
        'listCodePlacementPolicies',
        path.projectId,
        logParamsOf({ path }),
        ctx,
        data.listCodePlacementPolicies,
        (mode) => {
          projectOf(path.projectId);
          return mode === 'empty' ? data.listCodePlacementPolicies.empty : { policies };
        },
      ),
    saveCodePlacementPolicy: ({ path, body }, ctx) =>
      mock.mutation(
        'saveCodePlacementPolicy',
        { projectId: path.projectId, name: body.name },
        ctx,
        data.saveCodePlacementPolicy,
        () => {
          projectOf(path.projectId);
          if (!hasNote(body.note)) throw new ApiFailure(data.saveCodePlacementPolicy.error.error);
          const existing = policies.find((policy) => policy.name === body.name);
          const next: CodePlacementPolicy = {
            name: body.name,
            version: (existing?.version ?? 0) + 1,
            rules: body.rules,
            fallback: body.fallback,
            note: body.note,
            createdBy: MOCK_WORKFLOW_AUTHOR,
            createdAt: mock.iso(),
            usedBy: existing?.usedBy ?? [],
          };
          policies = [next, ...policies.filter((policy) => policy.name !== body.name)];
          return next;
        },
      ),
    listCodeHarnesses: ({ path }, ctx) =>
      mock.query('listCodeHarnesses', path.projectId, logParamsOf({ path }), ctx, data.listCodeHarnesses, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? data.listCodeHarnesses.empty : { harnesses, canWork: true };
      }),
    saveCodeHarness: ({ path, body }, ctx) =>
      mock.mutation(
        'saveCodeHarness',
        { projectId: path.projectId, name: body.name },
        ctx,
        data.saveCodeHarness,
        () => {
          projectOf(path.projectId);
          if (!hasNote(body.note)) throw new ApiFailure(data.saveCodeHarness.error.error);
          const version =
            Math.max(0, ...harnesses.filter((item) => item.name === body.name).map((item) => item.version)) + 1;
          const saved: CodeHarness = {
            ...SAMPLE_HARNESS,
            id: mock.newId(),
            name: body.name,
            version,
            spec: body.spec,
            note: body.note,
            createdAt: mock.iso(),
            decidedAt: mock.iso(),
          };
          harnesses = [
            saved,
            ...harnesses.map((item) =>
              item.name === body.name && item.status === 'active' ? { ...item, status: 'superseded' as const } : item,
            ),
          ];
          return saved;
        },
      ),
    proposeCodeHarness: ({ path, body }, ctx) =>
      mock.mutation(
        'proposeCodeHarness',
        { projectId: path.projectId, name: body.name },
        ctx,
        data.proposeCodeHarness,
        () => {
          projectOf(path.projectId);
          if (!hasNote(body.note)) throw new ApiFailure(data.proposeCodeHarness.error.error);
          const version =
            Math.max(0, ...harnesses.filter((item) => item.name === body.name).map((item) => item.version)) + 1;
          const proposal: CodeHarness = {
            ...SAMPLE_HARNESS_PROPOSAL,
            id: mock.newId(),
            name: body.name,
            version,
            spec: body.spec,
            note: body.note,
            proposedSessionId: body.sessionId,
            createdAt: mock.iso(),
          };
          harnesses = [proposal, ...harnesses];
          return proposal;
        },
      ),
    decideCodeHarness: ({ path, body }, ctx) =>
      mock.mutation('decideCodeHarness', path, ctx, data.decideCodeHarness, () => {
        projectOf(path.projectId);
        const found = harnesses.find((item) => item.id === path.harnessId);
        if (found?.status !== 'proposed') throw new ApiFailure(data.decideCodeHarness.error.error);
        const decided: CodeHarness = {
          ...found,
          status: body.accept ? 'active' : 'rejected',
          decidedBy: MOCK_WORKFLOW_AUTHOR,
          decidedAt: mock.iso(),
          decisionNote: body.note === '' ? null : body.note,
        };
        harnesses = harnesses.map((item) => {
          if (item.id === decided.id) return decided;
          return body.accept && item.name === decided.name && item.status === 'active'
            ? { ...item, status: 'superseded' as const }
            : item;
        });
        return decided;
      }),
    getCodeHarnessTaskSetup: ({ path }, ctx) =>
      mock.mutation('getCodeHarnessTaskSetup', path, ctx, data.getCodeHarnessTaskSetup, () => {
        projectOf(path.projectId);
        const active = harnesses.find((item) => item.name === path.name && item.status === 'active');
        if (active === undefined) throw new ApiFailure(data.getCodeHarnessTaskSetup.error.error);
        return { ...SAMPLE_TASK_SETUP, harness: { name: active.name, version: active.version } };
      }),
  };
};

export const workflowsMockFragment: MockFragment<typeof workflowsApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createWorkflowsMocks,
  handlers: createWorkflowsMock,
};
