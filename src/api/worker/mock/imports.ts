/**
 * Legacy project import's mock fragment: serves the variants in src/mocks/imports.mock.ts (it holds no data itself).
 * A created import is kept and then reads back as landed: each project `done` with the sample inventory and the blocks
 * chosen on the form, so the form, its blocks step, the progress and the inventory view can all be walked on the mock.
 */
import { AI_VENDOR_IDS, type CodeImportJob, type CodeImportReport, type importsApi } from '../../contract/index.ts';
import {
  createImportsMocks,
  SAMPLE_IMPORT_INVENTORY,
  SAMPLE_LICENCE_BLOCKED_JOB,
} from '../../../mocks/imports.mock.ts';
import { SAMPLE_BLOCKED_ANALYSIS } from '../../../mocks/imports-report.mock.ts';
import { arraySequence, updatedKey } from '../../../mocks/paginate.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createImportsMock: MockFeature<typeof importsApi> = (mock) => {
  const created = new Map<string, CodeImportJob>();
  /** Jobs read by id besides the created ones (not listed): the licence-blocked sample, as "import anyway" left it. */
  const known = new Map<string, CodeImportJob>([[SAMPLE_LICENCE_BLOCKED_JOB.id, SAMPLE_LICENCE_BLOCKED_JOB]]);
  /** Reports as decided in this session, by item id (each starts as the populated variant, renamed for its item). */
  const reports = new Map<string, CodeImportReport>();
  const reportOf = (importId: string, itemId: string): CodeImportReport | null => {
    const known = reports.get(itemId);
    if (known !== undefined) return known;
    const job =
      created.get(importId) ??
      (importId === mock.data.endpoints.getCodeImport.populated.id
        ? mock.data.endpoints.getCodeImport.populated
        : null);
    const item = job?.items.find((entry) => entry.id === itemId);
    if (item?.phase !== 'done') return null;
    const report = {
      ...mock.data.endpoints.getCodeImportReport.populated,
      importId,
      itemId,
      projectId: item.projectId,
      name: item.name,
    };
    reports.set(itemId, report);
    return report;
  };
  return {
    createCodeImport: ({ body }, ctx) => {
      const variants = mock.data.endpoints.createCodeImport;
      return mock.mutation('createCodeImport', null, ctx, variants, () => {
        const now = mock.iso();
        const job: CodeImportJob = {
          ...variants.success,
          id: mock.newId(),
          status: 'done',
          createdAt: now,
          updatedAt: now,
          finishedAt: now,
          items: body.projects.map((project) => ({
            id: mock.newId(),
            name: project.name,
            scope: project.scope ?? 'org',
            sourceKind: project.source.kind,
            sourceLabel:
              project.source.kind === 'git'
                ? project.source.url
                : project.source.kind === 'serverPath' || project.source.kind === 'workerPath'
                  ? project.source.path
                  : project.source.kind === 'folder'
                    ? String(project.source.files.length)
                    : project.source.kind === 'harness'
                      ? `${project.source.harness}: ${project.source.project}`
                      : project.name,
            projectId: mock.newId(),
            phase: 'done',
            filesDone: SAMPLE_IMPORT_INVENTORY.size.files,
            filesTotal: SAMPLE_IMPORT_INVENTORY.size.files,
            bytesDone: SAMPLE_IMPORT_INVENTORY.size.bytes,
            bytesTotal: SAMPLE_IMPORT_INVENTORY.size.bytes,
            ignored: 0,
            history: project.source.kind === 'git' ? 'kept' : 'imported',
            historyNote: null,
            error: null,
            inventory: SAMPLE_IMPORT_INVENTORY,
            secrets: [],
            // Asked to run none (`analysis: false`), or every AI vendor blocked on the form (A2d.3): no AI read it, as
            // the server would say.
            analysis:
              project.analysis === false
                ? { status: 'off', budgetUsd: 0, costUsd: 0, runs: [], off: { cause: 'not-asked', detail: null } }
                : AI_VENDOR_IDS.every((vendor) =>
                      (project.blocks ?? []).some((block) => block.kind === 'ai-vendor' && block.value === vendor),
                    )
                  ? SAMPLE_BLOCKED_ANALYSIS
                  : null,
            reimportOf: null,
            ...(project.blocks === undefined ? {} : { blocks: project.blocks }),
            // Another coding app's project: its chats, instructions and config came too (as the server's transfer).
            ...(project.source.kind === 'harness'
              ? {
                  harness: {
                    source: project.source.harness,
                    project: project.source.project,
                    state: 'done' as const,
                    transferId: mock.newId(),
                    chats: 14,
                    messages: 212,
                    instructionFiles: 2,
                    configFiles: 1,
                    error: null,
                  },
                }
              : {}),
          })),
        };
        created.set(job.id, job);
        return job;
      });
    },
    getCodeImport: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getCodeImport;
      return mock.query('getCodeImport', path.importId, null, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const job =
          created.get(path.importId) ??
          known.get(path.importId) ??
          (path.importId === variants.populated.id ? variants.populated : null);
        if (job === null) throw new ApiFailure(variants.error.error);
        return job;
      });
    },
    listCodeImports: ({ query }, ctx) => {
      const variants = mock.data.endpoints.listCodeImports;
      return mock.query('listCodeImports', undefined, query, ctx, variants, (mode) =>
        mode === 'empty'
          ? variants.empty
          : mock.page(arraySequence([...variants.populated.data, ...created.values()], updatedKey), query),
      );
    },
    getCodeImportReport: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getCodeImportReport;
      return mock.query('getCodeImportReport', path.itemId, null, ctx, variants, (mode) => {
        if (mode === 'empty') return variants.empty;
        const report = reportOf(path.importId, path.itemId);
        if (report === null) throw new ApiFailure(variants.error.error);
        return report;
      });
    },
    decideCodeImportSection: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.decideCodeImportSection;
      return mock.mutation('decideCodeImportSection', null, ctx, variants, () => {
        const report = reportOf(path.importId, path.itemId);
        const section = report?.sections.find((entry) => entry.key === path.section);
        if (report === null || section?.decision !== 'pending') throw new ApiFailure(variants.error.error);
        const sections = report.sections.map((entry) =>
          entry.key === path.section ? { ...entry, decision: body.decision } : entry,
        );
        const next = { ...report, sections, live: sections.every((entry) => entry.decision !== 'pending') };
        reports.set(path.itemId, next);
        return next;
      });
    },
    reimportCodeProject: ({ path }, ctx) => {
      const variants = mock.data.endpoints.reimportCodeProject;
      return mock.mutation('reimportCodeProject', null, ctx, variants, () => {
        const populated = mock.data.endpoints.getCodeImport.populated;
        const job = created.get(path.importId) ?? (path.importId === populated.id ? populated : null);
        const item = job?.items.find((entry) => entry.id === path.itemId);
        if (job === null || item === undefined) throw new ApiFailure(variants.error.error);
        const now = mock.iso();
        const again: CodeImportJob = {
          ...job,
          id: mock.newId(),
          createdAt: now,
          updatedAt: now,
          finishedAt: now,
          items: [{ ...item, id: mock.newId(), reimportOf: item.id }],
        };
        created.set(again.id, again);
        return again;
      });
    },
    importCodeProjectAnyway: ({ path }, ctx) => {
      const variants = mock.data.endpoints.importCodeProjectAnyway;
      return mock.mutation('importCodeProjectAnyway', null, ctx, variants, () => {
        const job = created.get(path.importId) ?? known.get(path.importId) ?? null;
        const item = job?.items.find((entry) => entry.id === path.itemId);
        if (job === null || item?.error?.licences === undefined) throw new ApiFailure(variants.error.error);
        // The mock runs the import again at once: the project lands (the server's job runs it in the background).
        const now = mock.iso();
        const again: CodeImportJob = {
          ...job,
          status: 'done',
          updatedAt: now,
          finishedAt: now,
          items: job.items.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  phase: 'done',
                  error: null,
                  filesDone: entry.filesTotal ?? 0,
                  bytesDone: entry.bytesTotal ?? 0,
                  history: 'imported',
                  inventory: SAMPLE_IMPORT_INVENTORY,
                  secrets: [],
                }
              : entry,
          ),
        };
        (created.has(job.id) ? created : known).set(job.id, again);
        return again;
      });
    },
    // @gen:handlers
  };
};

/** Legacy import's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const importsMockFragment: MockFragment<typeof importsApi> = {
  data: createImportsMocks,
  handlers: createImportsMock,
};
