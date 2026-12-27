/**
 * The sessions module (A2.3): the agent endpoints of src/api/contract/code.ts, over the agent runtime
 * (./service.ts). Its tables are ./migrations. In Manual an edit is reviewed hunk by hunk (`decideCodeEdit`, `reviewCodeHunk`,
 * ./review.ts and ./edits.ts); a turn a stopped process left running is ended by ./sweep.ts; rewind and the starting
 * context are ./rewind.ts. A client-hosted session (`toolHost: 'client'`, the CLI's) sends its tool calls to the
 * client as `tool.request` events and takes their results from `submitCodeToolResult` (./client-host.ts).
 * A reply's subagents are its crew (./crew.ts): `listCodeSubagents`, `actOnCodeSubagent` and the `code.crew`
 * realtime event. Local mode (L.4) runs on both dialects: its turns run in the in-process engine (../engine/local.ts:
 * journal, resume at start by ./local-resume.ts, drain at close), its prompts are filed as approvals too
 * (./local-approvals.ts) and its commands run in the local sandbox by default (./local-sandbox.ts). A session on
 * Claude Code here can start Claude Code's Ultrareview (`startCodeUltrareview`, `getCodeUltrareview`; ./ultrareview.ts):
 * a cloud review run in the background, stopped when its project is deleted, failed by a restart.
 */
import {
  actOnCodeSubagentRequestSchema,
  decideCodeEditRequestSchema,
  reviewCodeHunkRequestSchema,
  codeSessionPageSchema,
  codeSessionPeerFolderListSchema,
  codeSessionRunsOnSchema,
  codeSessionSchema,
  respondCodePermissionRequestSchema,
  codeStartingContextSchema,
  restoreCodeCheckpointResultSchema,
  rewindCodeSessionRequestSchema,
  rewindCodeSessionResultSchema,
  switchCodeMessageVersionResultSchema,
  compactCodeSessionRequestSchema,
  compactCodeSessionResultSchema,
  sendCodeMessageRequestSchema,
  steerCodeMessageRequestSchema,
  steerCodeMessageResultSchema,
  startCodeSessionRequestSchema,
  submitCodeToolResultRequestSchema,
  subagentListSchema,
  subagentNodeSchema,
  setCodeSessionRunsOnRequestSchema,
  updateCodeSessionRequestSchema,
  listPinnedCodeSessionsResultSchema,
  listProjectlessChatsResultSchema,
  moveProjectlessChatRequestSchema,
  startProjectlessChatRequestSchema,
  getCodeUltrareviewResultSchema,
  startCodeUltrareviewRequestSchema,
  startCodeUltrareviewResultSchema,
} from '../../../src/api/worker/http/code.ts';
import { messageCallsSchema } from '../../../src/api/worker/http/message-calls.ts';
import { messageCallsOf } from './message-calls.ts';
import {
  fileEditPartSchema,
  permissionRequestPartSchema,
  reviewHunkPartSchema,
} from '../../../src/api/worker/http/agent-parts.ts';
import {
  getClaudeCodeContextResultSchema,
  getCodeSessionAccountPicksResultSchema,
  getCodeSessionClaudeAccountsResultSchema,
  listCodeSessionClaudeConversationsResultSchema,
  continueCodeSessionClaudeConversationRequestSchema,
  getCodeSessionClaudeCodeResultSchema,
  syncClaudeCodeSessionsRequestSchema,
  syncClaudeCodeSessionsResultSchema,
} from '../../../src/api/worker/http/code.ts';
import { localPrincipal } from '../auth/local.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { claudeContextFor } from './claude-context.ts';
import { addClaudeLinkRoutes } from './claude-link-routes.ts';
import { addChatStripRoutes } from './chat-strip-routes.ts';
import { addShareRoutes } from './share-routes.ts';
import { SESSION_WRITER_HEADER } from '../../../src/api/contract/index.ts';
import { refuseWhileInTerminal } from './terminal/registry.ts';
import { addSessionTerminalRoutes } from './terminal/routes.ts';
import { endSessionTerminals } from './terminal/service.ts';
import { claudeCodeOf, markBackgroundSync, SYNC_EVERY_MS, syncClaudeTranscriptsOnce } from './claude-transcripts.ts';
import { foldAdoptedDuplicates } from './claude-duplicate-repair.ts';
import { decideEdit, reviewHunk } from './edits.ts';
import {
  messagePageSchema,
  messageSchema,
  setMessageFeedbackRequestSchema,
  setMessageFeedbackResultSchema,
} from '../../../src/api/worker/http/chat.ts';
import { setTurnFeedback } from './turn-feedback.ts';
import { listMessagePage, messageWhole } from './message-pages.ts';
import { areaPath, pageQueryShape } from '../../../src/api/worker/schemas.ts';
import * as z from 'zod';
import { randomUUID } from 'node:crypto';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { setWorkingProject } from './working-project.ts';
import { claudeConversationsOf, continueConversation } from './claude-conversations.ts';
import { isServerAdmin } from '../../core/auth/principal.ts';
import { refuseOutsideEngine } from './outside-engines.ts';
import { streamErrorOf } from './stream-error.ts';
import { signedIn } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { defineModule } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { crewsOf } from './crew.ts';
import { interruptWorkersAtStart } from './crew-restart.ts';
import {
  answeringReply,
  waitsOnPerson,
  answerPermission,
  stopReplyByPerson,
  sessionAnswering,
  ownerOf,
  refuseWhileUpdating,
  reply,
  restoreCheckpoint,
  sessionFor,
  startSession,
  submitToolResult,
  switchMode,
} from './service.ts';
import { liveTurnsOf } from './live.ts';
import { markClientHosted, toolHostKindOf } from './client-host.ts';
import { requireSessionsOf } from './session-access.ts';
import { asOwner, pgSessionStore, sessionOf } from './store.ts';
import { compactSession } from './compact.ts';
import { rewindSession, startingContextOf } from './rewind.ts';
import { switchVersion } from './versions.ts';
import { recoverOrphanedTurns, SWEEP_EVERY_MS, SWEEP_JOB, sweepOrphanedTurns } from './sweep.ts';
import { codeSessionOf } from './view.ts';
import {
  asProjectless,
  listProjectlessChats,
  moveProjectlessChat,
  startProjectlessChat,
  viewOf,
} from './projectless.ts';
import { isChatsContainer } from './projectless-runtime.ts';
import { resolveFocus, sessionFocusOf, setSessionFocus } from './focus.ts';
import { sessionChoiceOf, setSessionChoice, savedEffortOf } from './choice.ts';
import { checkClaudePick, claudeAccountsView } from './claude-account-pick.ts';
import { accountPicksView, setAccountPick } from './account-picks.ts';
import {
  cleanMachinesOff,
  cleanSessionProtections,
  FREE_COMMANDS_REFUSED,
  sessionLimitsOf,
  setSessionLimits,
} from './limits.ts';
import { cleanAccountCycle, recoverySettingsOf, setRecoverySettings } from './recovery-settings.ts';
import { cancelRecovery, recoveryOf } from './recovery-store.ts';
import { sandboxTool } from './local-sandbox.ts';
import { PINNED_FIRST, pinnedAtOf } from './pin-order.ts';
import { archiveSession, shelfFieldsOf, sessionShelfOf, trashSession, unarchiveSession } from './lifecycle.ts';
import { addLifecycleRoutes } from './lifecycle-routes.ts';
import { PURGE_EVERY_MS, PURGE_JOB, purgeDueSessions } from './purge.ts';
import { RECOVERY_JOB, type RecoveryJobPayload, runRecovery } from './recovery-runtime.ts';
import { keepTurnFiles, messageFiles, withOpenDocument } from './send-attachments.ts';
import { openDocumentReader } from '../documents/agent.ts';
import { sessionChatSettingsOf, setSessionChatSettings } from './turn-context.ts';
import { listPinnedSessions, sessionPinOf, setSessionPin } from './pins.ts';
import { peerFolders, runsOnView, sessionEngineOf, setRunsOn } from './runs-on.ts';
import { installMidTurn, steerMessage } from './mid-turn.ts';
import { pendingSteersOf } from './steers.ts';
import {
  failInterruptedUltrareviews,
  latestUltrareview,
  releaseProjectUltrareviews,
  startUltrareview,
  stopAllUltrareviews,
} from './ultrareview.ts';
import { localEngineOf, stopLocalEngine } from '../engine/local.ts';
import { resumeLocalRuns } from './local-resume.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { deploySessionSeams } from '../deploys/local-gate.ts';
import { deploysOf } from '../deploys/local.ts';

const pageQuery = z.object(pageQueryShape);
const peerFoldersQuery = z.object({ instance: z.string().min(1).max(200).optional() });
/** Where a `claude` run works in the project (root-relative): its area scopes the memory block (./claude-context.ts). */
const claudeContextQuery = z.object({ focusPath: areaPath.optional() });

export const sessionsModule = defineModule({
  id: 'sessions',
  migrations: new URL('./migrations/', import.meta.url),
  // A deleted project's running Ultrareviews are stopped (their rows go with its sessions).
  hooks: { releaseProject: (projectId, services) => Promise.resolve(releaseProjectUltrareviews(services, projectId)) },
  jobs: (services) => ({
    // The chat's own owner travels with the job (./recovery-runtime.ts › RecoveryJobPayload): the queue's handlers
    // run system-scoped, and a recovery claims, reads settings and finishes through its owner.
    [RECOVERY_JOB]: async (payload) => {
      const p = payload as RecoveryJobPayload;
      await runRecovery(services, p.owner, p.sessionId, p.generation, new Date());
    },
    // System scope, on purpose: every person's sessions whose time in the Trash is over (./purge.ts).
    [PURGE_JOB]: async () => {
      await purgeDueSessions(services);
    },
    // System scope, on purpose: turns orphaned by a stopped process, every person's (./sweep.ts).
    [SWEEP_JOB]: async () => {
      await sweepOrphanedTurns(
        services,
        (sessionId) => sessionAnswering(services, sessionId),
        // D.7: never while an update holds the sessions (./sweep.ts › sweepOrphanedTurns).
        () =>
          moduleRuns(services, 'deploys') && deploysOf(services).sessionsHeld() && !deploySessionSeams.sweepWhileHeld,
      );
    },
  }),
  http(app, services) {
    let sweep: NodeJS.Timeout | undefined;
    let claudeSync: NodeJS.Timeout | undefined;
    let purge: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      // An Ultrareview still `running` was cut off by the last stop: its findings were lost (./ultrareview.ts).
      await failInterruptedUltrareviews(services).catch((error: unknown) => {
        services.log.warn({ err: error }, 'sessions: interrupted Ultrareviews were not marked failed');
      });
      // Chats an older Claude account switch duplicated are folded back, once (./claude-duplicate-repair.ts).
      if (moduleRuns(services, 'engines'))
        await foldAdoptedDuplicates(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'sessions: chats a Claude account switch duplicated were not folded');
        });
      // Workers the last stop cut off: ended as interrupted, their session told at its next turn (./crew-restart.ts).
      await interruptWorkersAtStart(services).catch((error: unknown) => {
        services.log.warn({ err: error }, 'sessions: workers a restart stopped were not marked interrupted');
      });
      // Local mode (A2.2): the in-process engine first continues what the last launch left open (./local-resume.ts),
      // which also ends what nobody resumed; the old hosted build sweeps turns a stopped process left.
      const startup = (): Promise<unknown> =>
        (localEngineOf(services) === null
          ? recoverOrphanedTurns(services, (sessionId) => sessionAnswering(services, sessionId))
          : resumeLocalRuns(services, (sessionId) =>
              // only the session that asked this app to update itself, waiting to read the outcome (../deploys)
              moduleRuns(services, 'deploys')
                ? deploysOf(services)
                    .notes()
                    .waiting()
                    .some((note) => note.sessionId === sessionId)
                : false,
            )
        ).catch((error: unknown) => {
          services.log.warn({ err: error }, 'sessions: the startup sweep of orphaned turns failed');
        });
      // D.7: an update of this app holds the sessions from its restart until its health gate has passed; the turns a
      // drain left open continue only then (at once when no update is open). The page serves meanwhile.
      if (moduleRuns(services, 'deploys') && !deploySessionSeams.startUngated)
        deploysOf(services).whenSessionsRun(startup);
      else await startup();
      sweep = setInterval(() => {
        enqueue(services.db, SWEEP_JOB, {}, { dedupeKey: SWEEP_JOB }).catch((error: unknown) => {
          services.log.warn({ err: error }, 'sessions: could not schedule the sweep of orphaned turns');
        });
      }, SWEEP_EVERY_MS);
      sweep.unref();
      // The Trash lets go of what has been there 30 days (./purge.ts): hourly, and once at start.
      const schedulePurge = (): void => {
        enqueue(services.db, PURGE_JOB, {}, { dedupeKey: PURGE_JOB }).catch((error: unknown) => {
          services.log.warn({ err: error }, 'sessions: could not schedule the purge of the Trash');
        });
      };
      schedulePurge();
      purge = setInterval(schedulePurge, PURGE_EVERY_MS);
      purge.unref();
      // Local mode: Claude Code's transcripts under the person's account folders show here as they go (a terminal's
      // too: ./claude-transcripts.ts). One pass at a time; a failed pass is logged and the next one tries again.
      if (localEngineOf(services) !== null) {
        claudeSync = setInterval(() => {
          void localPrincipal(services.db, services.now())
            .then((principal) => syncClaudeTranscriptsOnce(services, principal))
            .catch((error: unknown) => {
              services.log.warn({ err: error }, 'sessions: Claude Code transcripts were not read');
            });
        }, SYNC_EVERY_MS);
        claudeSync.unref();
        // A session open in Claude Code's terminal (./terminal) relies on this pass for its turns while it runs.
        markBackgroundSync(services);
      }
    });
    app.addHook('preClose', async () => {
      clearInterval(sweep);
      clearInterval(claudeSync);
      clearInterval(purge);
      // A session open in its terminal (./terminal): its program ends with the app.
      await endSessionTerminals(services);
      // A running Ultrareview's CLI is stopped with the app (its row says so; it counts as a run).
      await stopAllUltrareviews(services);
      // A2.2: SIGTERM drains the in-process engine: each running turn pauses at its next step boundary (a `:drain`
      // checkpoint) and the next launch resumes it.
      await stopLocalEngine(services);
    });
  },
  routes(routes, services) {
    // What waits for a reply's end (settings changed mid-turn, a late message's reply) runs at its end (./mid-turn.ts).
    installMidTurn(services);
    // Every handler is `db: 'system'` and opens its own short tenant transactions (`asOwner`, `withTenant`): a turn
    // started or answered here runs on beyond the request, and in local mode SQLite has ONE connection, so a request
    // transaction held around that work would wait on itself.
    // Counted by SQLite: reading every turn whole to count it parsed a long session's 15 MB for each session listed.
    const countOf = async (owner: ReturnType<typeof ownerOf>, sessionId: string): Promise<number> => {
      const counted = await asOwner(services, owner, (db) =>
        db
          .selectFrom('agent_turns')
          .where('session_id', '=', sessionId)
          .where('status', '<>', 'running')
          .where('rewound_at', 'is', null)
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .executeTakeFirst(),
      );
      return (counted?.n ?? 0) * 2;
    };

    routes.add(
      'listCodeSessions',
      { db: 'system', query: pageQuery, response: codeSessionPageSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        const owner = ownerOf(principal);
        if (!isUuid(path.projectId)) throw notFound('The project');
        // Only a project the caller may open, or their own chats container (./session-access.ts, accounts phase 3b).
        await requireSessionsOf(services, principal, path.projectId, 'The project');
        const rows = await asOwner(services, owner, (db) =>
          db
            .selectFrom('agent_sessions')
            .selectAll()
            .where('project_id', '=', path.projectId)
            .where('parent_id', 'is', null)
            // A session in the Trash is hidden everywhere (./lifecycle.ts); an archived one is said `closed`.
            .where('deleted_at', 'is', null)
            // Pinned first, the newest pin first (./pins.ts), then the newest session.
            .orderBy(PINNED_FIRST)
            .orderBy('pinned_at', 'desc')
            .orderBy('created_at', 'desc')
            .orderBy('id', 'desc')
            .limit(query.limit)
            .execute(),
        );
        // A person's chats container lists its chats here too, each said to be projectless (the session picker).
        const projectless = await isChatsContainer(services, path.projectId);
        const sandboxAvailable = services.config.LOCAL_SANDBOX !== 'off' && (await sandboxTool()) !== null;
        const data = await Promise.all(
          rows.map(async (row) => {
            const view = codeSessionOf(
              sessionOf(row),
              await countOf(owner, row.id),
              row.tool_host,
              answeringReply(services, row.id),
              { focusPath: row.focus_path, areaId: row.area_id },
              waitsOnPerson(services, row.id),
            );
            const chosen = {
              ...view,
              modelId: row.model_id,
              effort: savedEffortOf(row),
              pinnedAt: pinnedAtOf(row),
              commands: row.commands,
              machinesOff: cleanMachinesOff(row.machines_off),
              autoResume: Boolean(row.auto_resume),
              accountCycling: Boolean(row.account_cycling),
              accountCycle: cleanAccountCycle(row.account_cycle),
              protections: cleanSessionProtections(row.protections),
              sandboxAvailable,
              ...shelfFieldsOf(row),
            };
            return projectless ? asProjectless(chosen) : chosen;
          }),
        );
        return { data, prevCursor: null, nextCursor: null };
      },
    );

    // A session's Claude Code side, for `<command> claude --resume <session>` on this machine (./claude-transcripts.ts).
    routes.add(
      'getCodeSessionClaudeCode',
      { db: 'system', response: getCodeSessionClaudeCodeResultSchema },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const found = await claudeCodeOf(services, principal, path.sessionId);
        if (found === null) throw notFound('The session’s Claude Code session');
        return found;
      },
    );
    // The memory Claude Code starts with in this project (its SessionStart hook: ./claude-context.ts).
    routes.add(
      'getClaudeCodeContext',
      { db: 'system', query: claudeContextQuery, response: getClaudeCodeContextResultSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        const project = await withTenant(
          services.db,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          (db) => openForCode(db, services, principal, path.projectId, 'read'),
        );
        // Scoped to the area holding the folder the run started in (./claude-context.ts).
        const context = await claudeContextFor(services, principal, project.id, { focusPath: query.focusPath ?? null });
        return { projectId: project.id, context };
      },
    );
    // Linked folders and transcripts a run registers itself (./claude-link-routes.ts).
    addClaudeLinkRoutes(routes, services);
    // The Code tab's chat strip (./chat-strip.ts): the person's chats across projects, and the dot each one wears.
    addChatStripRoutes(routes, services);
    // Terminal mode (./terminal): the session opened in its harness's own terminal, its one writer while open.
    addSessionTerminalRoutes(routes, services);
    // A projectless chat shared by link, view only (./shares.ts): the Chat tab's Share on the one chat.
    addShareRoutes(routes, services);
    // Reads Claude Code's transcripts now (the app also does it every few seconds): a person's "Refresh".
    routes.add(
      'syncClaudeCodeSessions',
      {
        db: 'system',
        body: syncClaudeCodeSessionsRequestSchema,
        response: syncClaudeCodeSessionsResultSchema,
        idempotent: false,
      },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        const project = await withTenant(
          services.db,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          (db) => openForCode(db, services, principal, path.projectId, 'read'),
        );
        return syncClaudeTranscriptsOnce(services, principal, { projectId: project.id });
      },
    );

    routes.add(
      'startCodeSession',
      { db: 'system', body: startCodeSessionRequestSchema, response: codeSessionSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
        const { project, focus } = await withTenant(services.db, tenant, async (db) => {
          const opened = await openForCode(db, services, principal, path.projectId, 'work');
          // The focus folder (./focus.ts), checked before the session exists: a bad one starts nothing. A
          // client-hosted session's folder is on the client, so the hub checks only its shape.
          const dir = body.toolHost === 'client' ? null : opened.dir;
          return { project: opened, focus: await resolveFocus(db, opened.id, dir, body) };
        });
        const session = await startSession(services, principal, project.id, {
          ...(body.title === undefined ? {} : { title: body.title }),
          mode: body.permissionMode ?? 'ask',
        });
        if (focus !== undefined) await withTenant(services.db, tenant, (db) => setSessionFocus(db, session.id, focus));
        // Where its tools run is fixed at the start: a client-hosted session's calls go to the client.
        if (body.toolHost === 'client') await markClientHosted(services, ownerOf(principal), session.id);
        // A new session has no pick: the person's defaults.
        return {
          ...codeSessionOf(session, 0, body.toolHost, null, focus ?? null),
          modelId: null,
          effort: null,
          claudeAccountId: null,
          pinnedAt: null,
          commands: null,
          machinesOff: [],
          protections: {},
          sandboxAvailable: services.config.LOCAL_SANDBOX !== 'off' && (await sandboxTool()) !== null,
        };
      },
    );

    /** The chat's usage-recovery fields (./recovery-settings.ts, ./recovery-store.ts): the two settings, always; the pending recovery only when one is scheduled. */
    const recoveryFieldsOf = async (principal: ReturnType<typeof signedIn>, sessionId: string) => {
      const owner = ownerOf(principal);
      const settings = await asOwner(services, owner, (db) => recoverySettingsOf(db, sessionId));
      const recovery = await recoveryOf(services, owner, sessionId);
      return {
        autoResume: settings.autoResume,
        accountCycling: settings.accountCycling,
        accountCycle: settings.accountCycle,
        ...(recovery === null ? {} : { recovery }),
      };
    };

    /** The session as its own read answers it (`getCodeSession`, and Restore's and Clear's answers). */
    const sessionView = async (principal: ReturnType<typeof signedIn>, sessionId: string) => {
      const session = await sessionFor(services, principal, sessionId);
      const owner = ownerOf(principal);
      const view = codeSessionOf(
        session,
        await countOf(owner, session.id),
        await toolHostKindOf(services, owner, session.id),
        answeringReply(services, session.id),
        await asOwner(services, owner, (db) => sessionFocusOf(db, session.id)),
        waitsOnPerson(services, session.id),
      );
      const choice = await asOwner(services, owner, (db) => sessionChoiceOf(db, session.id));
      const pin = await asOwner(services, owner, (db) => sessionPinOf(db, session.id));
      const limits = await asOwner(services, owner, (db) => sessionLimitsOf(db, session.id));
      const shelf = await asOwner(services, owner, (db) => sessionShelfOf(db, session.id));
      // Who answers its turns here (Claude Code as which account, and the models it takes): clients show it.
      return viewOf(
        services,
        {
          ...view,
          ...choice,
          ...pin,
          ...limits,
          ...(await recoveryFieldsOf(principal, session.id)),
          ...shelf,
          ...pendingSteersOf(services, session.id),
          ...(await asOwner(services, owner, (db) => sessionChatSettingsOf(db, session.id))),
          sandboxAvailable: services.config.LOCAL_SANDBOX !== 'off' && (await sandboxTool()) !== null,
          engine: await sessionEngineOf(services, owner, session.id),
        },
        principal,
      );
    };
    routes.add('getCodeSession', { db: 'system', response: codeSessionSchema }, ({ path, ctx }) => {
      if (!isUuid(path.sessionId)) throw notFound('The session');
      return sessionView(signedIn(ctx), path.sessionId);
    });
    // Archive, the Trash and Clear (./lifecycle-routes.ts).
    addLifecycleRoutes(routes, services, sessionView);

    // The Code tab's Pinned section (./pins.ts): the person's open pinned sessions across projects.
    routes.add('listPinnedCodeSessions', { db: 'system', response: listPinnedCodeSessionsResultSchema }, ({ ctx }) =>
      listPinnedSessions(services, signedIn(ctx)),
    );

    // Projectless chats (2026-11-24; ./projectless.ts): no project, no folder; never a Scratch project.
    routes.add('listProjectlessChats', { db: 'system', response: listProjectlessChatsResultSchema }, ({ ctx }) =>
      listProjectlessChats(services, signedIn(ctx)),
    );
    routes.add(
      'startProjectlessChat',
      { db: 'system', body: startProjectlessChatRequestSchema, response: codeSessionSchema },
      ({ body, ctx }) => startProjectlessChat(services, signedIn(ctx), body),
    );
    routes.add(
      'moveProjectlessChat',
      { db: 'system', body: moveProjectlessChatRequestSchema, response: codeSessionSchema },
      ({ path, body, ctx }) => moveProjectlessChat(services, signedIn(ctx), path.sessionId, body),
    );

    routes.add(
      'updateCodeSession',
      { db: 'system', body: updateCodeSessionRequestSchema, response: codeSessionSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        let session = await sessionFor(services, principal, path.sessionId);
        // Free (no sandbox) runs its commands as this app's own user on the machine it runs on: an admin's only (accounts
        // phase 5: that machine is Sandbox at most to anyone else). Refused before anything else changes.
        if (body.commands === 'free' && !isServerAdmin(principal)) throw forbidden(FREE_COMMANDS_REFUSED);
        if (body.permissionMode !== undefined)
          session = await switchMode(services, principal, session.id, body.permissionMode);
        if (body.title !== undefined)
          session = await pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID }).updateSession(
            session.id,
            { title: body.title },
          );
        // Archive replaced Close (./lifecycle.ts); read again after: its status changed.
        if (body.status === 'closed' || body.archived === true) await archiveSession(services, principal, session.id);
        if (body.archived === false) await unarchiveSession(services, principal, session.id);
        if (body.status !== undefined || body.archived !== undefined)
          session = await sessionFor(services, principal, session.id);
        const owner = ownerOf(principal);
        // The chat's Claude account (./claude-account-pick.ts): one the person may run it as, checked now.
        if (body.claudeAccountId !== undefined)
          await checkClaudePick(services, owner, session.id, session.projectId, body.claudeAccountId);
        // One platform's API account for the chat (./account-picks.ts): one the person may use, checked and kept now.
        if (body.accountPick !== undefined) await setAccountPick(services, owner, session.id, body.accountPick);
        // The model, effort and Claude account the person picked (./choice.ts): the same on every device.
        if (body.modelId !== undefined || body.effort !== undefined || body.claudeAccountId !== undefined) {
          const sessionId = session.id;
          await asOwner(services, owner, (db) =>
            setSessionChoice(db, sessionId, {
              ...(body.modelId === undefined ? {} : { modelId: body.modelId }),
              ...(body.effort === undefined ? {} : { effort: body.effort }),
              ...(body.claudeAccountId === undefined ? {} : { claudeAccountId: body.claudeAccountId }),
            }),
          );
        }
        // What it may use (./limits.ts): how its commands run, and the machines turned off for it.
        if (body.commands !== undefined || body.machinesOff !== undefined || body.protections !== undefined) {
          const sessionId = session.id;
          await asOwner(services, owner, (db) =>
            setSessionLimits(db, sessionId, {
              ...(body.commands === undefined ? {} : { commands: body.commands }),
              ...(body.machinesOff === undefined ? {} : { machinesOff: body.machinesOff }),
              ...(body.protections === undefined ? {} : { protections: body.protections }),
            }),
          );
        }
        // Usage recovery (./recovery-settings.ts, ./recovery-store.ts): the chat's two settings, and cancelling its pending recovery.
        if (body.autoResume !== undefined || body.accountCycling !== undefined || body.accountCycle !== undefined) {
          const sessionId = session.id;
          await asOwner(services, owner, (db) =>
            setRecoverySettings(db, sessionId, {
              ...(body.autoResume === undefined ? {} : { autoResume: body.autoResume }),
              ...(body.accountCycling === undefined ? {} : { accountCycling: body.accountCycling }),
              ...(body.accountCycle === undefined ? {} : { accountCycle: body.accountCycle }),
            }),
          );
        }
        if (body.cancelRecovery === true) await cancelRecovery(services, owner, session.id);
        // A Chat-tab chat's settings, the one chat's now (./turn-context.ts): its assistant, knowledge bases, memory.
        await setSessionChatSettings(services, principal, session.id, body);
        // A projectless chat's project to work in (./working-project.ts): one the person may change, from its next reply.
        if (body.workingProjectId !== undefined) {
          const set = await setWorkingProject(services, principal, session.id, body.workingProjectId);
          if (!set.ok) throw validation(set.reason);
        }
        // Pinned to the top of the lists and the Pinned section (./pins.ts); a closed session is done: unpinned.
        if (body.pinned !== undefined || session.status === 'closed') {
          const sessionId = session.id;
          const pinned = session.status !== 'closed' && body.pinned === true;
          await asOwner(services, owner, (db) => setSessionPin(db, sessionId, pinned, services.now()));
        }
        if (body.focusPath !== undefined || body.areaId !== undefined) {
          const projectId = session.projectId;
          const onClient = (await toolHostKindOf(services, owner, session.id)) === 'client';
          await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, async (db) => {
            const project = await openForCode(db, services, principal, projectId, 'read');
            const focus = await resolveFocus(db, project.id, onClient ? null : project.dir, body);
            if (focus !== undefined) await setSessionFocus(db, path.sessionId, focus);
          });
        }
        return viewOf(
          services,
          {
            ...codeSessionOf(
              session,
              await countOf(owner, session.id),
              await toolHostKindOf(services, owner, session.id),
              null,
              await asOwner(services, owner, (db) => sessionFocusOf(db, session.id)),
              waitsOnPerson(services, session.id),
            ),
            ...(await asOwner(services, owner, (db) => sessionChoiceOf(db, session.id))),
            ...(await asOwner(services, owner, (db) => sessionPinOf(db, session.id))),
            ...(await asOwner(services, owner, (db) => sessionLimitsOf(db, session.id))),
            ...(await recoveryFieldsOf(principal, session.id)),
            ...(await asOwner(services, owner, (db) => sessionChatSettingsOf(db, session.id))),
            ...(await asOwner(services, owner, (db) => sessionShelfOf(db, session.id))),
          },
          principal,
        );
      },
    );

    // Delete moves it to the Trash (./lifecycle.ts); "Delete forever" is the Trash's (./lifecycle-routes.ts).
    routes.add('deleteCodeSession', { db: 'system', response: null }, ({ path, ctx }) => {
      if (!isUuid(path.sessionId)) throw notFound('The session');
      return trashSession(services, signedIn(ctx), path.sessionId);
    });

    // The Claude accounts the chat may run its Claude Code turns as, and its pick (./claude-account-pick.ts).
    routes.add(
      'getCodeSessionClaudeAccounts',
      { db: 'system', response: getCodeSessionClaudeAccountsResultSchema },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const session = await sessionFor(services, principal, path.sessionId);
        return claudeAccountsView(services, ownerOf(principal), session.id, session.projectId);
      },
    );

    // The Claude Code conversations the chat has run in, and continuing an earlier one at its end
    // (./claude-conversations.ts; 2026-12-12).
    const conversationsView = async (principal: Principal, sessionId: string) => {
      const session = await sessionFor(services, principal, sessionId);
      const owner = ownerOf(principal);
      const picked = (await asOwner(services, owner, (db) => sessionChoiceOf(db, session.id))).claudeAccountId ?? null;
      const conversations = await claudeConversationsOf(services, owner, session.id, picked);
      return {
        session,
        picked,
        view: {
          sessionId: session.id,
          conversations: conversations.map(
            ({ accountId: _account, carryTo: _carryTo, ...conversation }) => conversation,
          ),
        },
      };
    };
    routes.add(
      'listCodeSessionClaudeConversations',
      { db: 'system', response: listCodeSessionClaudeConversationsResultSchema },
      async ({ path, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return (await conversationsView(signedIn(ctx), path.sessionId)).view;
      },
    );
    routes.add(
      'continueCodeSessionClaudeConversation',
      {
        db: 'system',
        body: continueCodeSessionClaudeConversationRequestSchema,
        response: listCodeSessionClaudeConversationsResultSchema,
      },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const { session, picked } = await conversationsView(principal, path.sessionId);
        await continueConversation(
          services,
          ownerOf(principal),
          session.id,
          picked,
          body.engineSessionId,
          session.status === 'running',
        );
        return (await conversationsView(principal, path.sessionId)).view;
      },
    );

    // The API accounts the chat may pick per platform on its harness, and its picks (./account-picks.ts).
    routes.add(
      'getCodeSessionAccountPicks',
      { db: 'system', response: getCodeSessionAccountPicksResultSchema },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const session = await sessionFor(services, principal, path.sessionId);
        return accountPicksView(services, ownerOf(principal), session.id);
      },
    );

    // L.23: where the session's turns run (here, or a paired peer's engine), and moving it.
    routes.add('getCodeSessionRunsOn', { db: 'system', response: codeSessionRunsOnSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      const session = await sessionFor(services, principal, path.sessionId);
      return runsOnView(services, ownerOf(principal), session.id);
    });

    // L.23: the folders the paired instances would run it in (each asked now; none below Direct there).
    routes.add(
      'getCodeSessionPeerFolders',
      { db: 'system', query: peerFoldersQuery, response: codeSessionPeerFolderListSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const session = await sessionFor(services, principal, path.sessionId);
        return peerFolders(services, session.id, query.instance ?? 'auto');
      },
    );

    routes.add(
      'setCodeSessionRunsOn',
      { db: 'system', body: setCodeSessionRunsOnRequestSchema, response: codeSessionRunsOnSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const session = await sessionFor(services, principal, path.sessionId);
        // Its terminal runs the harness it opened with: no other until it ends (./terminal).
        refuseWhileInTerminal(services, session.id);
        const clientHosted = (await toolHostKindOf(services, ownerOf(principal), session.id)) === 'client';
        return setRunsOn(services, principal, session, body, clientHosted);
      },
    );

    // Claude Code's Ultrareview (./ultrareview.ts): started in the background, answered at once; its latest row.
    routes.add(
      'startCodeUltrareview',
      // An Idempotency-Key replays its answer: a retried request never launches (and bills) a second review.
      { db: 'system', body: startCodeUltrareviewRequestSchema, response: startCodeUltrareviewResultSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        // Claude Code itself runs the review on this machine: an admin's only (accounts phase 5, ./outside-engines.ts).
        refuseOutsideEngine(principal);
        const session = await sessionFor(services, principal, path.sessionId);
        return startUltrareview(services, principal, session, body);
      },
    );
    routes.add(
      'getCodeUltrareview',
      { db: 'system', response: getCodeUltrareviewResultSchema },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        const session = await sessionFor(services, principal, path.sessionId);
        return latestUltrareview(services, ownerOf(principal), session.id);
      },
    );

    // A page at a time, bounded by count and by size, long texts as previews (./message-pages.ts).
    routes.add(
      'listCodeSessionMessages',
      { db: 'system', query: pageQuery, response: messagePageSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return listMessagePage(services, principal, path.sessionId, query);
      },
    );
    // One message whole: what a page carried as previews (`clipped`), for the card a person opens.
    routes.add('getCodeSessionMessage', { db: 'system', response: messageSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      return messageWhole(services, principal, path.sessionId, path.messageId);
    });

    // A reply's thumbs (./turn-feedback.ts), as the Chat tab rates its replies.
    routes.add(
      'setCodeMessageFeedback',
      { db: 'system', body: setMessageFeedbackRequestSchema, response: setMessageFeedbackResultSchema },
      ({ path, body, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return setTurnFeedback(services, signedIn(ctx), path.sessionId, path.messageId, body);
      },
    );

    routes.stream('sendCodeMessage', { body: sendCodeMessageRequestSchema }, async ({ path, body, ctx, open }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      await sessionFor(services, principal, path.sessionId);
      // D.7: a new turn while an update holds the sessions is refused here, before the stream opens (409). A page
      // re-attaching to a reply already running (`resumeAfter`) is not a new turn.
      if (body.resumeAfter === undefined && liveTurnsOf(services).running(path.sessionId) === null)
        refuseWhileUpdating(services);
      // The session open in its terminal has one writer, that terminal (./terminal): a new message is refused (409).
      // Its own program (a Cuck Code CLI) names itself with the terminal's secret and writes as usual.
      if (body.resumeAfter === undefined) {
        const writer = ctx.request.headers[SESSION_WRITER_HEADER];
        refuseWhileInTerminal(services, path.sessionId, typeof writer === 'string' ? writer : undefined);
      }
      // The files the person attached (./send-attachments.ts): a missing one is refused (404) before the stream opens.
      const files =
        body.resumeAfter === undefined
          ? await messageFiles(services, principal, path.sessionId, body.attachmentIds ?? [], body.content)
          : null;
      let filesKept = files === null;
      // Once the turn runs its files are its own (a page opened meanwhile shows them).
      const keepFiles = async (): Promise<void> => {
        if (filesKept || files === null) return;
        filesKept = await keepTurnFiles(
          services,
          principal,
          path.sessionId,
          body.assistantClientMessageId,
          files,
        ).catch((error: unknown) => {
          services.log.warn(
            { err: error, sessionId: path.sessionId },
            'sessions: the files of a message were not kept',
          );
          return true;
        });
      };
      const stream = open();
      try {
        for await (const event of reply(
          services,
          principal,
          path.sessionId,
          body.assistantClientMessageId,
          body.content,
          stream.signal,
          body.resumeAfter ?? 0,
          {
            ...(body.modelId === undefined ? {} : { modelId: body.modelId }),
            ...(body.effort === undefined ? {} : { effort: body.effort }),
          },
          [],
          null,
          body.liveActivity === true,
          body.snapshot === true,
          // The document in front of the person (a chat's canvas): the turn reads which one "it" is.
          withOpenDocument(
            files?.wiring,
            body.content,
            body.resumeAfter === undefined ? body.context?.documentId : undefined,
            openDocumentReader(services, principal),
          ),
        )) {
          stream.send(event);
          if (event.type !== 'message.created') await keepFiles();
        }
        await keepFiles();
      } catch (error) {
        // The page shows a generic sentence for a server error: the cause is kept here, with the session and request.
        services.log.error(
          { err: error, sessionId: path.sessionId, requestId: ctx.request.id },
          'sessions: a reply failed before or while it ran',
        );
        stream.send({
          type: 'message.error',
          messageId: body.assistantClientMessageId,
          error: streamErrorOf(error, ctx.request.id),
        });
      } finally {
        stream.end();
      }
    });

    // A message sent while the reply runs (./mid-turn.ts, ./steers.ts): it lands between the reply's steps.
    routes.add(
      'steerCodeMessage',
      { db: 'system', body: steerCodeMessageRequestSchema, response: steerCodeMessageResultSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        // The session open in its terminal has one writer, that terminal (./terminal), as for a message.
        const writer = ctx.request.headers[SESSION_WRITER_HEADER];
        refuseWhileInTerminal(services, path.sessionId, typeof writer === 'string' ? writer : undefined);
        return steerMessage(services, principal, path.sessionId, body);
      },
    );

    routes.add('cancelCodeMessage', { db: 'system', response: null }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      await sessionFor(services, principal, path.sessionId);
      stopReplyByPerson(services, path.sessionId, path.messageId);
      return null;
    });

    routes.add(
      'respondCodePermission',
      { db: 'system', body: respondCodePermissionRequestSchema, response: permissionRequestPartSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        await sessionFor(services, principal, path.sessionId);
        return answerPermission(services, path.sessionId, path.requestId, body.decision);
      },
    );

    routes.add(
      'decideCodeEdit',
      { db: 'system', body: decideCodeEditRequestSchema, response: fileEditPartSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        await sessionFor(services, principal, path.sessionId);
        return decideEdit(services, path.sessionId, path.editId, body);
      },
    );

    // One hunk of a pending edit, by its review card (the `review` action): its edit waits for the rest.
    routes.add(
      'reviewCodeHunk',
      { db: 'system', body: reviewCodeHunkRequestSchema, response: reviewHunkPartSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        await sessionFor(services, principal, path.sessionId);
        return reviewHunk(services, path.sessionId, path.partId, body);
      },
    );

    routes.add(
      'restoreCodeCheckpoint',
      { db: 'system', response: restoreCodeCheckpointResultSchema },
      async ({ path, ctx }) => restoreCheckpoint(services, signedIn(ctx), path.sessionId, path.checkpointId),
    );

    routes.add(
      'submitCodeToolResult',
      { db: 'system', body: submitCodeToolResultRequestSchema, response: null },
      async ({ path, body, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return submitToolResult(services, signedIn(ctx), path.sessionId, body.callId, body.result);
      },
    );

    routes.add(
      'rewindCodeSession',
      { db: 'system', body: rewindCodeSessionRequestSchema, response: rewindCodeSessionResultSchema },
      async ({ path, body, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return rewindSession(services, signedIn(ctx), path.sessionId, path.messageId, body.restore);
      },
    );

    // Another version of a message on show, with the conversation that followed it (./versions.ts).
    routes.add(
      'switchCodeMessageVersion',
      { db: 'system', response: switchCodeMessageVersionResultSchema },
      async ({ path, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return switchVersion(services, signedIn(ctx), path.sessionId, path.messageId);
      },
    );

    routes.add(
      'compactCodeSession',
      { db: 'system', body: compactCodeSessionRequestSchema, response: compactCodeSessionResultSchema },
      async ({ path, body, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return compactSession(services, signedIn(ctx), path.sessionId, body.focus, new AbortController().signal);
      },
    );

    routes.add(
      'getCodeSessionContext',
      { db: 'system', response: codeStartingContextSchema },
      async ({ path, ctx }) => {
        if (!isUuid(path.sessionId)) throw notFound('The session');
        return startingContextOf(services, signedIn(ctx), path.sessionId, new AbortController().signal);
      },
    );

    // A reply's AI calls (./message-calls.ts): its info line names every model it ran through.
    routes.add('getCodeMessageCalls', { db: 'system', response: messageCallsSchema }, async ({ path, ctx }) => {
      if (!isUuid(path.sessionId)) throw notFound('The session');
      return messageCallsOf(services, signedIn(ctx), path.sessionId, path.messageId);
    });

    // The session's crew (A2.7, ./crew.ts): the bar's list, and a crew card's pause, resume or stop.
    routes.add('listCodeSubagents', { db: 'system', response: subagentListSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.sessionId)) throw notFound('The session');
      await sessionFor(services, principal, path.sessionId);
      return crewsOf(services).list(ownerOf(principal), path.sessionId);
    });

    routes.add(
      'actOnCodeSubagent',
      { db: 'system', body: actOnCodeSubagentRequestSchema, response: subagentNodeSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        if (!isUuid(path.sessionId)) throw notFound('The session');
        await sessionFor(services, principal, path.sessionId);
        const node = crewsOf(services).act(ownerOf(principal), path.sessionId, path.subagentId, body.op);
        if (node === null) throw notFound('The subagent');
        return node;
      },
    );
  },
});
