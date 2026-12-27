/**
 * The coding workspace's mock fragment: one handler per request endpoint over the CodeWorkspace (./code-workspace.ts),
 * with the `?mock=` grammar applied like everywhere else. With `CAPABILITIES.code.enabled` off there is no workspace
 * (`mock.code` is null) and every endpoint answers `unavailable`.
 */
import type {
  ApiError,
  CodeBackupSettings,
  CodeRealtimeAction,
  CodeSessionRunsOn,
  CodeUltrareview,
  CursorPage,
  EndpointId,
  ProjectSecret,
  ProjectSecretList,
  RealtimeAction,
  codeApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { arraySequence, updatedKey } from '../../../mocks/paginate.ts';
import {
  codeErrors,
  createCodeMocks,
  SAMPLE_BACKUP,
  SAMPLE_BACKUP_SETTINGS,
  SAMPLE_SECRETS,
  SECRET_EDITOR_SELF,
  withMockOwner,
} from '../../../mocks/code.mock.ts';
import { SAMPLE_EGRESS } from '../../../mocks/code-egress.mock.ts';
import { blockOf, SAMPLE_DATA_TRAIL } from '../../../mocks/code-data-trail.mock.ts';
import type { GovernanceBlock } from '../../contract/data-trail.ts';
import { MOCK_TIMING } from '../../../mocks/timing.ts';
import type { CallContext } from '../backend.ts';
import { pendUntilAborted, sleep } from '../delay.ts';
import { mutationBehavior, queryBehavior } from '../mock-scenario.ts';
import type { MockContext, MockFeature, MockFragment } from './context.ts';
import { pageChatStrip } from './code-chat-strip.ts';
import { CodeWorkspace } from './code-workspace.ts';
import { planCanvasReply } from './canvas.ts';
import { canvasDraftPart, canvasEditPart } from '../../../mocks/chat.mock.ts';
import { documentsApi } from '../../contract/documents.ts';
import { appsApi } from '../../contract/apps.ts';
import { imagesApi } from '../../contract/images.ts';
import { planImagePart } from './images-reply.ts';
import { SAFETY_TRIGGERS } from '../../../mocks/moderation.mock.ts';
import { planAppPart } from './app-replies.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { importedChatsOf } from './imported-chats.ts';

type Endpoints = MockContext['data']['endpoints'];
interface QueryVariants {
  readonly error: ApiError;
  readonly loading: { readonly delayMs: number };
}

/** The coding workspace's own realtime actions (terminal input, language-server traffic); null for the others. */
function codeAction(action: RealtimeAction): CodeRealtimeAction | null {
  switch (action.type) {
    case 'code.terminal.input':
    case 'code.terminal.resize':
    case 'code.terminal.attach':
    case 'code.lsp.open':
    case 'code.lsp.change':
    case 'code.lsp.close':
    case 'code.lsp.request':
      return action;
    default:
      return null;
  }
}

export const createCodeMock: MockFeature<typeof codeApi> = (mock) => {
  // A project's blocks as the mock was last told them (A4b.4), so a save shows on the next read.
  const dataTrailBlocks = new Map<string, readonly GovernanceBlock[]>();
  // Where each session was last moved (Runs on), so the header's next read shows it, as the real server's does.
  const runsOn = new Map<string, CodeSessionRunsOn>();
  // Each session's Ultrareview once one was started here.
  const ultrareviews = new Map<string, CodeUltrareview>();
  const variants: Endpoints = mock.data.endpoints;
  // Client actions reach the workspace like any fragment's: over an open connection (MockRealtimeLink.onAction).
  mock.realtime.onAction((action) => {
    const code = codeAction(action);
    if (code !== null) mock.code?.action(code);
  });

  const workspace = (): CodeWorkspace => {
    if (!mock.code) throw new ApiFailure(codeErrors.disabled.error);
    return mock.code;
  };

  /** A GET: scenario behaviour, latency, then `serve` (async: the sandbox answers asynchronously). */
  const query = <T>(
    endpoint: EndpointId,
    log: unknown,
    ctx: CallContext,
    own: QueryVariants & { readonly empty: T },
    serve: (code: CodeWorkspace) => T | Promise<T>,
  ): Promise<T> =>
    mock.run(endpoint, log, ctx, async (signal) => {
      const code = workspace();
      const behavior = queryBehavior(mock.scenario.next(endpoint));
      if (behavior === 'pend') return pendUntilAborted(signal);
      await sleep(mock.latency(behavior === 'slow' ? own.loading.delayMs : MOCK_TIMING.requestMs), signal);
      if (behavior === 'fail') throw new ApiFailure(own.error.error);
      return behavior === 'empty' ? own.empty : serve(code);
    });

  /** A POST/PATCH/PUT/DELETE: scenario behaviour, latency, then `perform`. */
  const mutation = <T>(
    endpoint: EndpointId,
    log: unknown,
    ctx: CallContext,
    own: { readonly error: ApiError },
    perform: (code: CodeWorkspace) => T | Promise<T>,
  ): Promise<T> =>
    mock.run(endpoint, log, ctx, async (signal) => {
      const code = workspace();
      const behavior = mutationBehavior(mock.scenario.next(endpoint));
      if (behavior === 'pend') return pendUntilAborted(signal);
      await sleep(mock.latency(behavior === 'slow' ? MOCK_TIMING.slowRequestMs : MOCK_TIMING.requestMs), signal);
      if (behavior === 'fail') throw new ApiFailure(own.error.error);
      return perform(code);
    });

  const page = <T extends { readonly updatedAt: string; readonly id: string }>(
    items: readonly T[],
    query: { readonly limit: number; readonly before?: string; readonly after?: string },
  ): CursorPage<T> =>
    mock.page(
      arraySequence(
        [...items].sort((a, b) =>
          a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1,
        ),
        updatedKey,
      ),
      query,
    );

  // Secrets by reference (A3.14): the mock keeps names and metadata only, like the server's answers; a value sent to
  // it is dropped on arrival.
  const secrets = new Map<string, ProjectSecret>(
    SAMPLE_SECRETS.map((secret) => [`${secret.scope}:${secret.name}`, secret]),
  );
  const secretList = (scope: ProjectSecret['scope']): ProjectSecretList => {
    const items = [...secrets.values()].filter((secret) => scope === 'project' || secret.scope === 'org');
    const own = new Set(items.filter((secret) => secret.scope === 'project').map((secret) => secret.name));
    return {
      items: items
        .map((secret) => ({
          ...secret,
          overridden: secret.scope === 'org' && scope === 'project' && own.has(secret.name),
        }))
        .sort((a, b) => (a.name === b.name ? (a.scope < b.scope ? 1 : -1) : a.name < b.name ? -1 : 1)),
      canManage: true,
    };
  };
  const putSecret = (
    scope: ProjectSecret['scope'],
    name: string,
    body: { readonly value?: unknown; readonly description?: string | undefined },
  ): ProjectSecret => {
    // Like the server: a value is required (the mock checks it is there, then drops it).
    if (typeof body.value !== 'string' || body.value.length === 0)
      throw new ApiFailure(codeErrors.secretValueMissing.error);
    const description = body.description;
    const before = secrets.get(`${scope}:${name}`);
    const secret: ProjectSecret = {
      name,
      scope,
      description: description ?? before?.description ?? '',
      source: 'manual',
      overridden: false,
      updatedAt: new Date(mock.now()).toISOString(),
      updatedBy: SECRET_EDITOR_SELF,
      lastUsedAt: before?.lastUsedAt ?? null,
    };
    secrets.set(`${scope}:${name}`, secret);
    return secret;
  };
  const deleteSecret = (scope: ProjectSecret['scope'], name: string): null => {
    if (!secrets.delete(`${scope}:${name}`)) throw new ApiFailure(codeErrors.secretNotFound.error);
    return null;
  };
  let backupSettings: CodeBackupSettings = SAMPLE_BACKUP_SETTINGS;

  return {
    // Each with its owner, as the server's list answers it; the sample person is an admin, so `scope=all` adds
    // everyone else's projects.
    listCodeProjects: ({ query: q }, ctx) =>
      query('listCodeProjects', { query: q }, ctx, variants.listCodeProjects, (code) =>
        page((q.scope === 'all' ? code.everyonesProjects() : code.projects()).map(withMockOwner), q),
      ),
    createCodeProject: ({ body }, ctx) =>
      mutation('createCodeProject', null, ctx, variants.createCodeProject, (code) => code.createProject(body)),
    getCodeProject: ({ path: { projectId } }, ctx) =>
      query('getCodeProject', { projectId }, ctx, variants.getCodeProject, (code) => code.openProject(projectId)),
    updateCodeProject: ({ path: { projectId }, body }, ctx) =>
      mutation('updateCodeProject', { projectId }, ctx, variants.updateCodeProject, (code) =>
        code.updateProject(projectId, body),
      ),
    listCodeTree: ({ path: { projectId }, query: q }, ctx) =>
      query('listCodeTree', { projectId, query: q }, ctx, variants.listCodeTree, (code) =>
        code.tree(projectId, q.path),
      ),
    readCodeFile: ({ path: { projectId }, query: q }, ctx) =>
      query('readCodeFile', { projectId }, ctx, variants.readCodeFile, (code) =>
        code.readFile(projectId, q.path, q.startLine, q.endLine),
      ),
    readCodeFileBytes: ({ path: { projectId }, query: q }, ctx) =>
      query('readCodeFileBytes', { projectId }, ctx, variants.readCodeFileBytes, (code) =>
        code.readBytes(projectId, q.path),
      ),
    writeCodeFile: ({ path: { projectId }, body }, ctx) =>
      mutation('writeCodeFile', { projectId }, ctx, variants.writeCodeFile, (code) =>
        code.writeFile(projectId, body.path, body.content, body.baseEtag),
      ),
    createCodeFolder: ({ path: { projectId }, body }, ctx) =>
      mutation('createCodeFolder', { projectId }, ctx, variants.createCodeFolder, (code) =>
        code.createFolder(projectId, body.path),
      ),
    placeCodeUpload: ({ path: { projectId }, body }, ctx) =>
      mutation('placeCodeUpload', { projectId }, ctx, variants.placeCodeUpload, async (code) => {
        // The bytes the mock kept of the upload (none for an unknown id: refused like the server's).
        const attachment = mock.attachments.get(body.uploadId);
        if (attachment === undefined) throw new ApiFailure(codeErrors.uploadMissing.error);
        const blob = mock.uploadedFiles.get(body.uploadId);
        const bytes = blob === undefined ? new Uint8Array(0) : new Uint8Array(await blob.arrayBuffer());
        return code.placeUpload(projectId, body.path, bytes, body.onConflict ?? 'ask');
      }),
    searchCode: ({ path: { projectId }, query: q }, ctx) =>
      query('searchCode', { projectId }, ctx, variants.searchCode, (code) =>
        code.search(projectId, q.q, q.regex === true, q.caseSensitive === true, q.include, q.limit),
      ),
    getCodeGitStatus: ({ path: { projectId } }, ctx) =>
      query('getCodeGitStatus', { projectId }, ctx, variants.getCodeGitStatus, (code) =>
        code.git(projectId, 'git.status', {}),
      ),
    getCodeGitDiff: ({ path: { projectId }, query: q }, ctx) =>
      query('getCodeGitDiff', { projectId }, ctx, variants.getCodeGitDiff, (code) =>
        code.git(projectId, 'git.diff', {
          ...(q.path === undefined ? {} : { path: q.path }),
          ...(q.staged === undefined ? {} : { staged: q.staged }),
        }),
      ),
    commitCode: ({ path: { projectId }, body }, ctx) =>
      mutation('commitCode', { projectId }, ctx, variants.commitCode, (code) =>
        code.git(projectId, 'git.commit', {
          message: body.message,
          ...(body.paths === undefined ? {} : { paths: body.paths }),
        }),
      ),
    listCodeCommits: ({ path: { projectId }, query: q }, ctx) =>
      query('listCodeCommits', { projectId, query: q }, ctx, variants.listCodeCommits, async (code) => {
        const log = await code.git(projectId, 'git.log', {
          limit: 200,
          ...(q.path === undefined ? {} : { path: q.path }),
        });
        const ascending = [...log.commits].reverse();
        return mock.page(
          arraySequence(ascending, (commit) => [ascending.indexOf(commit)]),
          {
            limit: q.limit,
            ...(q.before === undefined ? {} : { before: q.before }),
            ...(q.after === undefined ? {} : { after: q.after }),
          },
        );
      }),
    listCodeBranches: ({ path: { projectId } }, ctx) =>
      query('listCodeBranches', { projectId }, ctx, variants.listCodeBranches, (code) =>
        code.git(projectId, 'git.branch.list', {}),
      ),
    createCodeBranch: ({ path: { projectId }, body }, ctx) =>
      mutation('createCodeBranch', { projectId }, ctx, variants.createCodeBranch, (code) =>
        code.git(projectId, 'git.branch.create', body),
      ),
    switchCodeBranch: ({ path: { projectId }, body }, ctx) =>
      mutation('switchCodeBranch', { projectId }, ctx, variants.switchCodeBranch, (code) =>
        code.git(projectId, 'git.branch.switch', body),
      ),
    openCodeTerminal: ({ path: { projectId }, body }, ctx) =>
      mutation('openCodeTerminal', { projectId }, ctx, variants.openCodeTerminal, (code) =>
        code.openTerminal(projectId, body.cols, body.rows, body.cwd),
      ),
    closeCodeTerminal: ({ path: { projectId, terminalId } }, ctx) =>
      mutation('closeCodeTerminal', { projectId, terminalId }, ctx, variants.closeCodeTerminal, (code) =>
        code.closeTerminal(projectId, terminalId),
      ),
    startCodeTestRun: ({ path: { projectId }, body }, ctx) =>
      mutation('startCodeTestRun', { projectId }, ctx, variants.startCodeTestRun, (code) =>
        code.startTests(projectId, body.filter),
      ),
    getCodeTestRun: ({ path: { projectId, runId } }, ctx) =>
      query('getCodeTestRun', { projectId, runId }, ctx, variants.getCodeTestRun, (code) =>
        code.testRun(projectId, runId),
      ),
    cancelCodeTestRun: ({ path: { projectId, runId } }, ctx) =>
      mutation('cancelCodeTestRun', { projectId, runId }, ctx, variants.cancelCodeTestRun, (code) =>
        code.cancelTests(projectId, runId),
      ),
    getCodeDiagnostics: ({ path: { projectId }, query: q }, ctx) =>
      query('getCodeDiagnostics', { projectId }, ctx, variants.getCodeDiagnostics, (code) => ({
        diagnostics: code.diagnostics(projectId, q.path),
      })),
    listCodeSessions: ({ path: { projectId }, query: q }, ctx) =>
      query('listCodeSessions', { projectId, query: q }, ctx, variants.listCodeSessions, (code) =>
        page(code.sessions(projectId), q),
      ),
    startCodeSession: ({ path: { projectId }, body }, ctx) =>
      mutation('startCodeSession', { projectId }, ctx, variants.startCodeSession, (code) =>
        code.startSession(projectId, body),
      ),
    getCodeSession: ({ path: { sessionId } }, ctx) =>
      query('getCodeSession', { sessionId }, ctx, variants.getCodeSession, (code) => code.session(sessionId)),
    updateCodeSession: ({ path: { sessionId }, body }, ctx) =>
      mutation('updateCodeSession', { sessionId }, ctx, variants.updateCodeSession, (code) =>
        code.updateSession(sessionId, body),
      ),
    deleteCodeSession: ({ path: { sessionId } }, ctx) =>
      mutation('deleteCodeSession', { sessionId }, ctx, variants.deleteCodeSession, (code) =>
        code.deleteSession(sessionId),
      ),
    listCodeSessionMessages: ({ path: { sessionId }, query: q }, ctx) =>
      query('listCodeSessionMessages', { sessionId, query: q }, ctx, variants.listCodeSessionMessages, (code) =>
        mock.page(
          arraySequence(code.messages(sessionId), (message) => [message.position]),
          q,
        ),
      ),
    steerCodeMessage: ({ path: { sessionId }, body }, ctx) =>
      mutation('steerCodeMessage', { sessionId }, ctx, variants.steerCodeMessage, (code) =>
        code.steer(sessionId, body),
      ),
    respondCodePermission: ({ path: { sessionId, requestId }, body }, ctx) =>
      mutation('respondCodePermission', { sessionId, requestId }, ctx, variants.respondCodePermission, (code) =>
        code.respondPermission(sessionId, requestId, body.decision),
      ),
    decideCodeEdit: ({ path: { sessionId, editId }, body }, ctx) =>
      mutation('decideCodeEdit', { sessionId, editId }, ctx, variants.decideCodeEdit, (code) =>
        code.decideEdit(sessionId, editId, body),
      ),
    reviewCodeHunk: ({ path: { sessionId, partId } }, ctx) =>
      mutation('reviewCodeHunk', { sessionId, partId }, ctx, variants.reviewCodeHunk, (code) =>
        code.reviewHunk(sessionId),
      ),
    restoreCodeCheckpoint: ({ path: { sessionId, checkpointId } }, ctx) =>
      mutation('restoreCodeCheckpoint', { sessionId, checkpointId }, ctx, variants.restoreCodeCheckpoint, (code) =>
        code.restoreCheckpoint(sessionId, checkpointId),
      ),
    submitCodeToolResult: ({ path: { sessionId }, body }, ctx) =>
      mutation('submitCodeToolResult', { sessionId, callId: body.callId }, ctx, variants.submitCodeToolResult, (code) =>
        code.submitToolResult(sessionId, body.callId, body.result),
      ),
    rewindCodeSession: ({ path: { sessionId, messageId }, body }, ctx) =>
      mutation('rewindCodeSession', { sessionId, messageId }, ctx, variants.rewindCodeSession, (code) =>
        code.rewind(sessionId, messageId, body.restore),
      ),
    switchCodeMessageVersion: ({ path: { sessionId, messageId } }, ctx) =>
      mutation('switchCodeMessageVersion', { sessionId, messageId }, ctx, variants.switchCodeMessageVersion, (code) =>
        code.switchVersion(sessionId, messageId),
      ),
    compactCodeSession: ({ path: { sessionId } }, ctx) =>
      mutation('compactCodeSession', { sessionId }, ctx, variants.compactCodeSession, (code) => {
        code.requireSession(sessionId);
        return { ...variants.compactCodeSession.success };
      }),
    getCodeSessionContext: ({ path: { sessionId } }, ctx) =>
      query('getCodeSessionContext', { sessionId }, ctx, variants.getCodeSessionContext, (code) =>
        code.startingContext(sessionId),
      ),
    listCodeFiles: ({ path: { projectId }, query: q }, ctx) =>
      query('listCodeFiles', { projectId, query: q }, ctx, variants.listCodeFiles, (code) =>
        code.files(projectId, q.q, q.limit),
      ),
    listCodeProjectEgress: ({ path: { projectId } }, ctx) =>
      query('listCodeProjectEgress', { projectId }, ctx, variants.listCodeProjectEgress, (code) => {
        const network = code.peekProject(projectId).settings.network;
        // The mock's own log: what a sandbox with this setting would have asked for (none with the network off).
        return { ...SAMPLE_EGRESS, network, items: network === 'off' ? [] : SAMPLE_EGRESS.items };
      }),
    getCodeProjectDataTrail: ({ path: { projectId } }, ctx) =>
      query('getCodeProjectDataTrail', { projectId }, ctx, variants.getCodeProjectDataTrail, (code) => {
        code.requireProject(projectId);
        return {
          ...SAMPLE_DATA_TRAIL,
          projectBlocks: dataTrailBlocks.get(projectId) ?? SAMPLE_DATA_TRAIL.projectBlocks,
        };
      }),
    updateCodeProjectBlocks: ({ path: { projectId }, body }, ctx) =>
      mutation('updateCodeProjectBlocks', { projectId }, ctx, variants.updateCodeProjectBlocks, (code) => {
        code.requireProject(projectId);
        const blocks = body.blocks.map((block, n) => blockOf(n + 1, 'project', block, 0));
        dataTrailBlocks.set(projectId, blocks);
        return { ...SAMPLE_DATA_TRAIL, projectBlocks: blocks };
      }),
    listCodeProjectSecrets: ({ path: { projectId } }, ctx) =>
      query('listCodeProjectSecrets', { projectId }, ctx, variants.listCodeProjectSecrets, (code) => {
        code.requireProject(projectId);
        return secretList('project');
      }),
    putCodeProjectSecret: ({ path: { projectId, name }, body }, ctx) =>
      mutation('putCodeProjectSecret', { projectId, name }, ctx, variants.putCodeProjectSecret, (code) => {
        code.requireProject(projectId);
        return putSecret('project', name, body);
      }),
    deleteCodeProjectSecret: ({ path: { projectId, name } }, ctx) =>
      mutation('deleteCodeProjectSecret', { projectId, name }, ctx, variants.deleteCodeProjectSecret, (code) => {
        code.requireProject(projectId);
        return deleteSecret('project', name);
      }),
    listOrgSecrets: (_params, ctx) =>
      query('listOrgSecrets', null, ctx, variants.listOrgSecrets, () => secretList('org')),
    putOrgSecret: ({ path: { name }, body }, ctx) =>
      mutation('putOrgSecret', { name }, ctx, variants.putOrgSecret, () => putSecret('org', name, body)),
    deleteOrgSecret: ({ path: { name } }, ctx) =>
      mutation('deleteOrgSecret', { name }, ctx, variants.deleteOrgSecret, () => deleteSecret('org', name)),
    getCodeProjectBackup: ({ path: { projectId } }, ctx) =>
      query('getCodeProjectBackup', { projectId }, ctx, variants.getCodeProjectBackup, (code) => {
        code.requireProject(projectId);
        return { ...SAMPLE_BACKUP, projectId };
      }),
    checkCodeProjectBackup: ({ path: { projectId } }, ctx) =>
      mutation('checkCodeProjectBackup', { projectId }, ctx, variants.checkCodeProjectBackup, (code) => {
        code.requireProject(projectId);
        return {
          ...SAMPLE_BACKUP,
          projectId,
          restoreCheck: { result: 'match' as const, checkedAt: new Date(mock.now()).toISOString(), detail: null },
        };
      }),
    getCodeBackupSettings: (_params, ctx) =>
      query('getCodeBackupSettings', null, ctx, variants.getCodeBackupSettings, () => backupSettings),
    updateCodeBackupSettings: ({ body }, ctx) =>
      mutation('updateCodeBackupSettings', null, ctx, variants.updateCodeBackupSettings, () => {
        backupSettings = { ...backupSettings, retentionDays: body.retentionDays };
        return backupSettings;
      }),
    listCodeSubagents: ({ path: { sessionId } }, ctx) =>
      query('listCodeSubagents', { sessionId }, ctx, variants.listCodeSubagents, (code) => code.subagents(sessionId)),
    actOnCodeSubagent: ({ path: { sessionId, subagentId }, body }, ctx) =>
      mutation('actOnCodeSubagent', { sessionId, subagentId }, ctx, variants.actOnCodeSubagent, (code) =>
        code.actOnSubagent(sessionId, subagentId, body.op),
      ),
    getCodeSessionRunsOn: ({ path: { sessionId } }, ctx) =>
      query('getCodeSessionRunsOn', { sessionId }, ctx, variants.getCodeSessionRunsOn, (code) => {
        code.session(sessionId);
        const known = runsOn.get(sessionId) ?? { ...variants.getCodeSessionRunsOn.populated, sessionId };
        // Switched to Claude Code (as the chat's account) or another harness here: it answers as that.
        const engine = known.peer === null ? code.claudeEngine(sessionId) : null;
        const harness = code.harnessOf(sessionId);
        return engine === null ? { ...known, harness } : { ...known, engine, harness };
      }),
    getCodeSessionPeerFolders: ({ path: { sessionId } }, ctx) =>
      query('getCodeSessionPeerFolders', { sessionId }, ctx, variants.getCodeSessionPeerFolders, (code) => {
        code.session(sessionId);
        return { ...variants.getCodeSessionPeerFolders.populated, sessionId };
      }),
    setCodeSessionRunsOn: ({ path: { sessionId }, body }, ctx) =>
      mutation('setCodeSessionRunsOn', { sessionId }, ctx, variants.setCodeSessionRunsOn, (code) => {
        code.session(sessionId);
        const base = variants.setCodeSessionRunsOn.success;
        const machine =
          body.machine === undefined || body.machine === null
            ? null
            : (() => {
                const wanted = body.machine;
                const choice = base.machineChoices.find((entry) => entry.machineId === wanted.machineId);
                return {
                  machineId: wanted.machineId,
                  name: choice?.name ?? wanted.machineId,
                  folder: wanted.folder,
                  state: 'ready' as const,
                  reason: null,
                };
              })();
        // The Harness menu and Convert harness: Claude Code as the chat's account, another harness, or this app's agent.
        const engine =
          body.harness !== undefined
            ? code.setHarness(sessionId, body.harness)
            : body.claudeCode === undefined
              ? null
              : body.claudeCode
                ? code.setClaudeCode(sessionId, true)
                : (code.setClaudeCode(sessionId, false), { kind: 'agent' as const });
        const next: CodeSessionRunsOn = {
          ...base,
          ...(engine === null ? {} : { engine }),
          harness: code.harnessOf(sessionId),
          sessionId,
          machine,
          peer:
            body.peer === null
              ? null
              : {
                  instanceId: body.peer.instance,
                  name: body.peer.instance,
                  engine: body.peer.engine,
                  folder: body.peer.folder,
                  state: 'ready' as const,
                  reason: null,
                },
        };
        runsOn.set(sessionId, next);
        return next;
      }),
    getCodeProjectDeletion: ({ path: { projectId } }, ctx) =>
      query('getCodeProjectDeletion', { projectId }, ctx, variants.getCodeProjectDeletion, (code) =>
        code.deletionOf(projectId),
      ),
    deleteCodeProject: ({ path: { projectId } }, ctx) =>
      mutation('deleteCodeProject', { projectId }, ctx, variants.deleteCodeProject, (code) =>
        code.deleteProject(projectId),
      ),
    getCodeSessionClaudeCode: ({ path: { sessionId } }, ctx) => {
      const variants = mock.data.endpoints.getCodeSessionClaudeCode;
      return mock.query('getCodeSessionClaudeCode', undefined, null, ctx, variants, (mode) => {
        workspace().requireSession(sessionId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    getClaudeCodeContext: ({ path: { projectId } }, ctx) => {
      const variants = mock.data.endpoints.getClaudeCodeContext;
      return mock.query('getClaudeCodeContext', undefined, null, ctx, variants, (mode) => {
        workspace().requireProject(projectId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    syncClaudeCodeSessions: ({ path: { projectId } }, ctx) => {
      const variants = mock.data.endpoints.syncClaudeCodeSessions;
      return mock.mutation('syncClaudeCodeSessions', null, ctx, variants, () => {
        workspace().requireProject(projectId);
        return variants.success;
      });
    },
    listCodeFolderLinks: (_params, ctx) => {
      const variants = mock.data.endpoints.listCodeFolderLinks;
      return mock.query('listCodeFolderLinks', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' ? variants.empty : variants.populated,
      );
    },
    putCodeFolderLink: ({ path: { projectId }, body }, ctx) => {
      const variants = mock.data.endpoints.putCodeFolderLink;
      return mock.mutation('putCodeFolderLink', null, ctx, variants, () => {
        workspace().requireProject(projectId);
        return { ...variants.success, projectId, folder: body.folder };
      });
    },
    registerClaudeTranscript: ({ path: { projectId } }, ctx) => {
      const variants = mock.data.endpoints.registerClaudeTranscript;
      return mock.mutation('registerClaudeTranscript', null, ctx, variants, () => {
        workspace().requireProject(projectId);
        return variants.success;
      });
    },
    listProjectlessChats: (_params, ctx) =>
      query('listProjectlessChats', undefined, ctx, variants.listProjectlessChats, (code) => ({
        chats: code.chats(),
      })),
    startProjectlessChat: ({ body }, ctx) =>
      mutation('startProjectlessChat', null, ctx, variants.startProjectlessChat, (code) => code.startChat(body)),
    moveProjectlessChat: ({ path: { sessionId }, body }, ctx) =>
      mutation('moveProjectlessChat', { sessionId }, ctx, variants.moveProjectlessChat, (code) =>
        code.moveChat(sessionId, body),
      ),
    listPinnedCodeSessions: (_params, ctx) =>
      query('listPinnedCodeSessions', undefined, ctx, variants.listPinnedCodeSessions, (code) => ({
        sessions: code.pinned(),
      })),
    getCodeMessageCalls: ({ path: { sessionId, messageId } }, ctx) => {
      const variants = mock.data.endpoints.getCodeMessageCalls;
      return mock.query('getCodeMessageCalls', undefined, null, ctx, variants, (mode) => {
        // A session or message the workspace does not hold is not found.
        if (mode !== 'empty') {
          const code = workspace();
          code.requireSession(sessionId);
          const held = code.messages(sessionId).some((m) => m.id === messageId || m.replyId === messageId);
          if (!held) throw new ApiFailure(codeErrors.messageNotFound.error);
        }
        return { ...(mode === 'empty' ? variants.empty : variants.populated), messageId };
      });
    },
    // A started review is the session's latest from then on (it stays running: the mock has no cloud to wait on).
    startCodeUltrareview: ({ path: { sessionId }, body }, ctx) => {
      const variants = mock.data.endpoints.startCodeUltrareview;
      return mock.mutation('startCodeUltrareview', null, ctx, variants, () => {
        workspace().requireSession(sessionId);
        const review = { ...variants.success, sessionId, target: body.target ?? null };
        ultrareviews.set(sessionId, review);
        return review;
      });
    },
    getCodeUltrareview: ({ path: { sessionId } }, ctx) => {
      const variants = mock.data.endpoints.getCodeUltrareview;
      return mock.query('getCodeUltrareview', undefined, null, ctx, variants, (mode) => {
        workspace().requireSession(sessionId);
        const started = ultrareviews.get(sessionId);
        if (started !== undefined) return { sessionId, review: started };
        return { ...(mode === 'empty' ? variants.empty : variants.populated), sessionId };
      });
    },
    // The workspace's messages are never clipped (the mock keeps every session short): the message as it is.
    getCodeSessionMessage: ({ path: { sessionId, messageId } }, ctx) =>
      query('getCodeSessionMessage', { sessionId, messageId }, ctx, variants.getCodeSessionMessage, (code) => {
        const found = code
          .messages(sessionId)
          .find((message) => message.id === messageId || message.replyId === messageId);
        if (found === undefined) throw new ApiFailure(codeErrors.messageNotFound.error);
        return found;
      }),
    // The chat strip over the workspace's sessions (the server's order and paging: ./code-chat-strip.ts).
    listCodeChatStrip: ({ query: q }, ctx) =>
      query('listCodeChatStrip', { query: q }, ctx, variants.listCodeChatStrip, (code) =>
        pageChatStrip(code.chatStripEntries(), q),
      ),
    markCodeSessionSeen: ({ path: { sessionId } }, ctx) =>
      mutation('markCodeSessionSeen', { sessionId }, ctx, variants.markCodeSessionSeen, (code) =>
        code.markSeen(sessionId),
      ),
    getCodeSessionClaudeAccounts: ({ path: { sessionId } }, ctx) =>
      query('getCodeSessionClaudeAccounts', { sessionId }, ctx, variants.getCodeSessionClaudeAccounts, (code) =>
        code.claudeAccounts(sessionId),
      ),
    listCodeSessionClaudeConversations: ({ path: { sessionId } }, ctx) =>
      query(
        'listCodeSessionClaudeConversations',
        { sessionId },
        ctx,
        variants.listCodeSessionClaudeConversations,
        (code) => code.claudeConversations(sessionId),
      ),
    continueCodeSessionClaudeConversation: ({ path: { sessionId }, body }, ctx) =>
      mutation(
        'continueCodeSessionClaudeConversation',
        { sessionId },
        ctx,
        variants.continueCodeSessionClaudeConversation,
        (code) => code.continueClaudeConversation(sessionId, body.engineSessionId),
      ),
    getCodeSessionAccountPicks: ({ path: { sessionId } }, ctx) =>
      query('getCodeSessionAccountPicks', { sessionId }, ctx, variants.getCodeSessionAccountPicks, (code) =>
        code.accountPicks(sessionId),
      ),
    setCodeMessageFeedback: ({ path: { sessionId, messageId }, body }, ctx) => {
      const reason = body.value === 'down' ? (body.reason ?? null) : null;
      return mutation(
        'setCodeMessageFeedback',
        { sessionId, messageId, value: body.value },
        ctx,
        variants.setCodeMessageFeedback,
        (code) => {
          const rated = code.rate(sessionId, messageId, body.value === null ? null : { value: body.value, reason });
          if (!rated) throw new ApiFailure(codeErrors.messageNotFound.error);
          return { messageId, value: body.value, reason };
        },
      );
    },
    listCodeShelf: ({ query: q }, ctx) =>
      query('listCodeShelf', { query: q }, ctx, variants.listCodeShelf, (code) => code.shelf(q.shelf)),
    restoreCodeSession: ({ path: { sessionId } }, ctx) =>
      mutation('restoreCodeSession', { sessionId }, ctx, variants.restoreCodeSession, (code) =>
        code.restore(sessionId),
      ),
    purgeCodeSession: ({ path: { sessionId } }, ctx) =>
      mutation('purgeCodeSession', { sessionId }, ctx, variants.purgeCodeSession, (code) => code.purge(sessionId)),
    emptyCodeTrash: (_params, ctx) =>
      mutation('emptyCodeTrash', null, ctx, variants.emptyCodeTrash, (code) => code.purge()),
    clearCodeSession: ({ path: { sessionId } }, ctx) =>
      mutation('clearCodeSession', { sessionId }, ctx, variants.clearCodeSession, (code) => code.clear(sessionId)),
    listCodeSessionTimers: (_params, ctx) => {
      const variants = mock.data.endpoints.listCodeSessionTimers;
      return mock.query('listCodeSessionTimers', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' ? variants.empty : variants.populated,
      );
    },
    cancelCodeSessionTimer: (_params, ctx) => {
      const variants = mock.data.endpoints.cancelCodeSessionTimer;
      return mock.mutation('cancelCodeSessionTimer', null, ctx, variants, () => variants.success);
    },
    // @gen:handlers
  };
};

/** Code's fragment for the mock backend's table (./fragments.ts): loaded on the first code request. */
export const codeMockFragment: MockFragment<typeof codeApi> = {
  data: createCodeMocks,
  // Folded at build time: with the workspace off, the sandbox, the sample project and the agent are dead code.
  provides: (mock) => ({
    code: CAPABILITIES.code.enabled
      ? new CodeWorkspace({
          now: () => mock.now(),
          newId: () => mock.newId(),
          latency: (ms) => mock.latency(ms),
          push: (event) => {
            mock.realtime.push(event);
          },
          lifetime: mock.realtime.lifetime,
          attachment: (id) => mock.attachments.get(id),
          // The Chat tab's old assistant conversations, as the import leaves them: sessions with their turns.
          importedChats: () => importedChatsOf(mock.chat, mock.seed),
          // The Chat tab's cards on sessions: a draft asked for in a projectless chat writes its document, an app asked
          // for (apps.inChat) its app, a picture asked for (media.imageGeneration) its generation; the reply's card
          // opens beside the chat (documents and apps) or shows the pictures.
          ...(CAPABILITIES.chat.canvas || CAPABILITIES.apps.inChat || CAPABILITIES.media.imageGeneration
            ? {
                canvasPart: async (content: string, sessionId: string, documentId?: string) => {
                  // A draft asked for writes a document; "make it shorter" with the document in context (the message's
                  // `context.documentId`) writes its next version.
                  if (CAPABILITIES.chat.canvas) {
                    // The documents fragment lends the store the document is written to.
                    await mock.need(documentsApi);
                    const canvas = planCanvasReply(mock, {
                      content,
                      ...(documentId === undefined ? {} : { documentId }),
                    });
                    if (canvas !== null) return canvas.bind(canvas.edits ? canvasEditPart() : canvasDraftPart());
                  }
                  if (CAPABILITIES.apps.inChat) {
                    await mock.need(appsApi);
                    const app = planAppPart(mock, content);
                    if (app !== null) return app;
                  }
                  if (!CAPABILITIES.media.imageGeneration) return null;
                  await mock.need(imagesApi);
                  return planImagePart(mock, sessionId, content);
                },
              }
            : {}),
          // The output classifier's verdict on a projectless chat's reply (moderation.outputSafety).
          ...(CAPABILITIES.moderation.outputSafety
            ? { safetyOf: (content: string) => SAFETY_TRIGGERS.find((each) => each.ask.test(content))?.safety ?? null }
            : {}),
        })
      : null,
  }),
  handlers: createCodeMock,
};
