/**
 * The code module (A1.13): every non-agent endpoint of src/api/contract/code.ts after the projects (those are
 * ./projects-module.ts, A1.3) — the file tree, files with etags, search, "go to file", git, terminals, test runs and
 * diagnostics — over the project's folder and its sandbox (./workspace.ts, ./execution.ts), plus the realtime
 * actions for terminal input and the language-server proxy. The agent endpoints (sessions, messages, permissions,
 * edits, checkpoints, tool results) are A2's.
 *
 *   ./workspace.ts          who may read or work in a project; its folder, sandbox and per-request tool host
 *   ./execution.ts          where commands run: the sandbox (./sandbox-execution.ts) or, in local mode, this machine
 *   ./files.ts, ./git.ts    the endpoints, each a tool call (./tools.ts)
 *   ./live.ts               terminals and test runs, streamed over realtime
 *   ./sample.ts             what a new project starts with (empty, the sample; git cloning refused for now)
 *   ./sandbox/Dockerfile    the sandbox image (shell, git, Node 24)
 *
 * Language intelligence answers no diagnostics and `unavailable` to `code.lsp.request` until a language server runs
 * in the sandbox (open under A1.13: the app hides it behind `CAPABILITIES.code.languageServer`).
 */
import * as z from 'zod';
import {
  codeDiagnosticsSchema,
  codeFileListSchema,
  codeFileSchema,
  codeFileWrittenSchema,
  codeSearchResultSchema,
  codeTerminalSchema,
  codeTestRunSchema,
  codeTreeListingSchema,
  codeFolderCreatedSchema,
  codeUploadPlacedSchema,
  commitCodeRequestSchema,
  createCodeBranchRequestSchema,
  createCodeFolderRequestSchema,
  gitBranchListOutputSchema,
  gitBranchOutputSchema,
  gitCommitOutputSchema,
  gitCommitPageSchema,
  gitDiffOutputSchema,
  gitStatusOutputSchema,
  openCodeTerminalRequestSchema,
  placeCodeUploadRequestSchema,
  startCodeTestRunRequestSchema,
  writeCodeFileRequestSchema,
} from '../../../src/api/worker/http/code.ts';
import { pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import { normalizeRelative } from '../../../packages/tool-host/src/policy/paths.ts';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import { isServerAdmin, LOCAL_ORG_ID, type Principal } from '../../core/auth/principal.ts';
import { HttpError, validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { commit, createBranch, gitDiff, gitStatus, listBranches, listCommits, switchBranch } from './git.ts';
import { readFileBytes } from './file-bytes.ts';
import { listFiles, listTree, readFile, searchCode, writeFile } from './files.ts';
import { createFolder, entryPath, placeUpload } from './tree-adds.ts';
import { ensureLocalCodeSandbox } from '../sandboxes/local-code.ts';
import { openPersonTerminal } from './person-terminal.ts';
import { LiveWork } from './live.ts';
import { codeRealtimeAction } from './terminal-actions.ts';
import { TOOL_ERROR_TO_API } from './tools.ts';
import { wholeSuiteCommand } from '../test-runs/commands.ts';
import { openForCode, workspacesOf, type OpenProject } from './workspace.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { sharedPathRefusal } from '../co-editing/guard.ts';
import { coEditingOf } from '../co-editing/workspace.ts';

/** Refuses a tree save of a file that has an open shared copy (A4g.9), while the co-editing module runs. */
function refuseSharedPath(services: AppServices, projectId: string, file: string): void {
  if (!moduleRuns(services, 'co-editing')) return;
  const shared = sharedPathRefusal(coEditingOf(services).service, projectId, {
    tool: 'fs.write',
    input: { path: file },
  });
  if (shared !== null)
    throw new HttpError(
      'forbidden',
      `${shared} is shared: save it through its shared copy (Shared files › Edit together), not the file tree`,
    );
}

const optionalText = z.string().min(1).optional();
const flag = z.stringbool().optional();
const line = z.coerce.number().int().min(1).optional();

const treeQuery = z.object({ path: optionalText, skip: z.coerce.number().int().min(0).optional() });
const fileQuery = z.object({ path: z.string().min(1), startLine: line, endLine: line });
const bytesQuery = z.object({ path: z.string().min(1) });
const searchQuery = z.object({
  q: z.string().min(1).max(1000),
  regex: flag,
  caseSensitive: flag,
  include: optionalText,
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
const diffQuery = z.object({ path: optionalText, staged: flag });
const commitsQuery = z.object({ ...pageQueryShape, path: optionalText });
const diagnosticsQuery = z.object({ path: optionalText });
const filesQuery = z.object({
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

const lives = new WeakMap<AppServices, LiveWork>();
/** This app's terminals and test runs (exported for ./terminal-resume.test.ts, which drives a terminal of its own). */
export const liveOf = (services: AppServices): LiveWork => {
  let live = lives.get(services);
  if (live === undefined) {
    live = new LiveWork(services);
    lives.set(services, live);
  }
  return live;
};

const identityOf = (principal: Principal) => ({
  name: principal.displayName || principal.email,
  email: principal.email,
});

/** The project and a tool host on it, for one request. */
async function workOn(ctx: HandlerContext, projectId: string, need: 'read' | 'work') {
  const principal = signedIn(ctx);
  const project = await openForCode(ctx.db, ctx.services, principal, projectId, need);
  const host = await workspacesOf(ctx.services).host(project, identityOf(principal));
  return { principal, project, host };
}

/** Runs `fn` with a tool host that is disposed after (its calls end with the request). */
async function withHost<T>(
  ctx: HandlerContext,
  projectId: string,
  need: 'read' | 'work',
  fn: (work: Awaited<ReturnType<typeof workOn>>) => Promise<T>,
): Promise<T> {
  const work = await workOn(ctx, projectId, need);
  try {
    return await fn(work);
  } finally {
    await work.host.dispose();
  }
}

/** A root-relative directory inside the project (for a terminal's cwd), or the tool error as an API error. */
async function directoryIn(project: OpenProject, cwd: string | undefined): Promise<string> {
  if (cwd === undefined) return '.';
  try {
    const rel = normalizeRelative(cwd);
    await (await NodeFs.create(project.dir)).directory(rel);
    return rel;
  } catch (error) {
    if (error instanceof ToolFailure) throw new HttpError(TOOL_ERROR_TO_API[error.error.code], error.error.message);
    throw error;
  }
}

export const codeModule = defineModule({
  id: 'code',
  routes(routes) {
    routes.add(
      'listCodeTree',
      { query: treeQuery, response: codeTreeListingSchema, db: 'system' },
      ({ path, query, ctx }) =>
        withHost(ctx, path.projectId, 'read', ({ host, project }) => listTree(host, project, query.path, query.skip)),
    );
    routes.add('readCodeFile', { query: fileQuery, response: codeFileSchema, db: 'system' }, ({ path, query, ctx }) =>
      withHost(ctx, path.projectId, 'read', ({ host }) => readFile(host, query.path, query.startLine, query.endLine)),
    );
    routes.bytes('readCodeFileBytes', { query: bytesQuery }, ({ path, query, ctx }) =>
      withHost(ctx, path.projectId, 'read', ({ host, project }) => readFileBytes(host, project, query.path)),
    );
    routes.add(
      'writeCodeFile',
      { body: writeCodeFileRequestSchema, response: codeFileWrittenSchema, bodyLimit: 8 * 1024 * 1024, db: 'system' },
      ({ path, body, ctx }) =>
        withHost(ctx, path.projectId, 'work', async ({ host, project, principal }) => {
          // A4g.9: a file agents (or people) share is written only through its shared copy (Shared files › Edit
          // together); a tree save would be overwritten, or refused `disk_conflict` at the copy's next write.
          refuseSharedPath(ctx.services, project.id, body.path);
          // A NEW file (no etag: "New file" in the tree) is an addition, held to the tree's rules: never `.git` at
          // any depth (the tool host checks only the first segment, and a nested repository's hooks would run), the
          // protected globs matched without case where the file system has none, a portable name.
          if (body.baseEtag === null) entryPath(project, body.path);
          // The limit's walk and the write run outside any transaction (this route is on the system handle); the
          // rows go in one short transaction after.
          const written = await writeFile(ctx.services, host, project, body);
          await ctx.tenant(async (trx) => {
            // A new file from the tree ("New file") is an addition to the project: audited like a new folder or an
            // upload (./tree-adds.ts). A save of an existing file is not.
            if (written.created) {
              await ctx.services.hooks.recordAudit(trx, {
                orgId: project.place.orgId ?? principal.org?.id ?? LOCAL_ORG_ID,
                action: 'project.filesAdded',
                actorId: principal.userId,
                actorName: principal.displayName,
                targetKind: 'project',
                targetId: project.id,
                targetLabel: project.name,
                ipAddress: ctx.request.ip,
                details: { path: written.path, kind: 'file', via: 'new' },
              });
            }
            await ctx.services.hooks.publishRealtime(
              trx,
              { users: [principal.userId] },
              { type: 'code.files.changed', projectId: project.id, paths: [written.path] },
            );
          });
          return written;
        }),
    );
    routes.add(
      'createCodeFolder',
      { body: createCodeFolderRequestSchema, response: codeFolderCreatedSchema, db: 'system' },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const created = await createFolder(
          (fn) => ctx.tenant(fn),
          ctx.services,
          principal,
          project,
          body,
          ctx.request.ip,
        );
        await ctx.tenant((trx) =>
          ctx.services.hooks.publishRealtime(
            trx,
            { users: [principal.userId] },
            { type: 'code.files.changed', projectId: project.id, paths: [created.path] },
          ),
        );
        return created;
      },
    );
    routes.add(
      'placeCodeUpload',
      { body: placeCodeUploadRequestSchema, response: codeUploadPlacedSchema, db: 'system' },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const request = {
          uploadId: body.uploadId,
          path: body.path,
          ...(body.onConflict === undefined ? {} : { onConflict: body.onConflict }),
        };
        const placed = await placeUpload(
          (fn) => ctx.tenant(fn),
          ctx.services,
          principal,
          project,
          request,
          ctx.request.ip,
          (file) => {
            refuseSharedPath(ctx.services, project.id, file);
          },
        );
        if (placed.outcome !== 'skipped') {
          await ctx.tenant((trx) =>
            ctx.services.hooks.publishRealtime(
              trx,
              { users: [principal.userId] },
              { type: 'code.files.changed', projectId: project.id, paths: [placed.path] },
            ),
          );
        }
        return placed;
      },
    );
    routes.add(
      'searchCode',
      { query: searchQuery, response: codeSearchResultSchema, db: 'system' },
      ({ path, query, ctx }) =>
        withHost(ctx, path.projectId, 'read', ({ host }) =>
          searchCode(host, {
            q: query.q,
            ...(query.regex === undefined ? {} : { regex: query.regex }),
            ...(query.caseSensitive === undefined ? {} : { caseSensitive: query.caseSensitive }),
            ...(query.include === undefined ? {} : { include: query.include }),
            ...(query.limit === undefined ? {} : { limit: query.limit }),
          }),
        ),
    );
    routes.add(
      'listCodeFiles',
      { query: filesQuery, response: codeFileListSchema, db: 'system' },
      ({ path, query, ctx }) =>
        withHost(ctx, path.projectId, 'read', ({ host }) => listFiles(host, query.q, query.limit)),
    );

    // ── git ─────────────────────────────────────────────────────────────────────────────────────────
    routes.add('getCodeGitStatus', { response: gitStatusOutputSchema, db: 'system' }, ({ path, ctx }) =>
      withHost(ctx, path.projectId, 'read', ({ host }) => gitStatus(host)),
    );
    routes.add(
      'getCodeGitDiff',
      { query: diffQuery, response: gitDiffOutputSchema, db: 'system' },
      ({ path, query, ctx }) =>
        withHost(ctx, path.projectId, 'read', ({ host }) =>
          gitDiff(host, {
            ...(query.path === undefined ? {} : { path: query.path }),
            ...(query.staged === undefined ? {} : { staged: query.staged }),
          }),
        ),
    );
    routes.add(
      'commitCode',
      { body: commitCodeRequestSchema, response: gitCommitOutputSchema, db: 'system' },
      ({ path, body, ctx }) => withHost(ctx, path.projectId, 'work', ({ host }) => commit(host, body)),
    );
    routes.add(
      'listCodeCommits',
      { query: commitsQuery, response: gitCommitPageSchema, db: 'system' },
      ({ path, query, ctx }) =>
        withHost(ctx, path.projectId, 'read', ({ host }) =>
          listCommits(host, {
            limit: query.limit,
            ...(query.before === undefined ? {} : { before: query.before }),
            ...(query.after === undefined ? {} : { after: query.after }),
            ...(query.path === undefined ? {} : { path: query.path }),
          }),
        ),
    );
    routes.add('listCodeBranches', { response: gitBranchListOutputSchema, db: 'system' }, ({ path, ctx }) =>
      withHost(ctx, path.projectId, 'read', ({ host }) => listBranches(host)),
    );
    routes.add(
      'createCodeBranch',
      { body: createCodeBranchRequestSchema, response: gitBranchOutputSchema },
      ({ path, body, ctx }) =>
        withHost(ctx, path.projectId, 'work', ({ host, project, principal }) =>
          createBranch(ctx.db, ctx.services, host, project, principal.userId, body),
        ),
    );
    routes.add(
      'switchCodeBranch',
      { body: z.object({ name: z.string().min(1).max(255) }).readonly(), response: gitBranchOutputSchema },
      ({ path, body, ctx }) =>
        withHost(ctx, path.projectId, 'work', ({ host, project, principal }) =>
          switchBranch(ctx.db, ctx.services, host, project, principal.userId, body.name),
        ),
    );

    // ── terminals ───────────────────────────────────────────────────────────────────────────────────
    routes.add(
      'openCodeTerminal',
      { body: openCodeTerminalRequestSchema, response: codeTerminalSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const cwd = await directoryIn(project, body.cwd);
        // An admin's is a shell on this machine; anyone else's runs in their commands' sandbox, or is refused when
        // there is none (accounts phase 5, ./person-terminal.ts).
        return liveOf(ctx.services).openTerminal(project.id, principal.userId, body, (sink) =>
          openPersonTerminal(ctx.services, principal, project, { cols: body.cols, rows: body.rows, cwd }, sink),
        );
      },
    );
    routes.add('closeCodeTerminal', { response: codeTerminalSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
      return liveOf(ctx.services).closeTerminal(project.id, principal.userId, path.terminalId);
    });

    // ── test runs ───────────────────────────────────────────────────────────────────────────────────
    routes.add(
      'startCodeTestRun',
      { body: startCodeTestRunRequestSchema, response: codeTestRunSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        if (project.settings.testCommand?.trim() === '') throw validation('The project’s test command is blank.');
        // None named: the tree's own runner (its test script, else the runner it names), never every file under node.
        const command = await wholeSuiteCommand(project.dir, project.settings.testCommand);
        // The project's own test command is code from the repository: it runs where this machine's setting says,
        // in the command sandbox by default (L.8, ../sandboxes/local-code.ts), ensured before it starts.
        const sandbox = await ensureLocalCodeSandbox(ctx.services, project.id, project.dir, isServerAdmin(principal));
        const host = await workspacesOf(ctx.services).host(project, identityOf(principal), { processes: sandbox.wrap });
        return liveOf(ctx.services).startTests(project.id, principal.userId, host, command, body.filter);
      },
    );
    routes.add('getCodeTestRun', { response: codeTestRunSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
      return liveOf(ctx.services).testRun(project.id, principal.userId, path.runId);
    });
    routes.add('cancelCodeTestRun', { response: codeTestRunSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
      return liveOf(ctx.services).cancelTests(project.id, principal.userId, path.runId);
    });

    // ── language intelligence (no language server yet) ──────────────────────────────────────────────
    routes.add(
      'getCodeDiagnostics',
      { query: diagnosticsQuery, response: codeDiagnosticsSchema },
      async ({ path, ctx }) => {
        await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
        return { diagnostics: [] };
      },
    );
  },
  hooks: {
    realtimeAction: (action, context) => codeRealtimeAction(action, context, liveOf(context.services)),
  },
  http(fastify, services) {
    fastify.addHook('preClose', async () => {
      await liveOf(services).dispose();
    });
  },
});
