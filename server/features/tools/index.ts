/**
 * Agent tool registration per session (A2.8, A2.9, A2.13), server side: which tool sets a session's runtime gets beyond
 * the registered folders. The web and install tools need what only the server has (the provider, the SSRF-safe
 * fetch, the egress trail, the runner's catalogue), so they are built here and passed to `createRuntime` as
 * `extraToolSets`; the written-tool registry is per runtime and its `sessionTools` rides next to them.
 */
import {
  createAcceptanceToolSet,
  createAutohubToolSet,
  createCapabilityGapsToolSet,
  createImportToolSet,
  createPluginStageToolSet,
  createInstallToolSet,
  createOwnLaneToolSet,
  createPreviewToolSet,
  createQuestionToolSet,
  createReproToolSet,
  createRunsToolSet,
  createSecretsToolSet,
  createTestChangeToolSet,
  createTestFollowToolSet,
  createSshToolSet,
  createTimerToolSet,
  createPanelToolSet,
  createWorkingProjectToolSet,
  createWebToolSet,
  createWrittenTools,
  type ToolSet,
  type WrittenToolOptions,
} from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { WebAccessDeps } from '../../core/net/web-search.ts';
import { questionSink } from '../attention/questions.ts';
import { ownLaneAccess } from '../sessions/own-lane-tool.ts';
import { createCanvasToolSet } from '../documents/tools.ts';
import { timerAccess } from '../schedules/timer-access.ts';
import { isChatsContainer } from '../sessions/projectless-runtime.ts';
import { workingProjectAccess } from '../sessions/working-project.ts';
import { capabilityGapSink } from '../capability-gaps/service.ts';
import { createDatabasesToolSet } from '../databases/tools.ts';
import { issueReportSink } from './issue-reports.ts';
import { pluginStageAccessFor } from '../app-link/plugin-builder/tool-access.ts';
import { pluginStageSeams } from '../app-link/plugin-builder/seams.ts';
import { autohubAccessFor } from '../app-link/hub-tools/access.ts';
import { acceptanceToolAccess } from '../acceptance/tool-port.ts';
import { hubCardSeams } from '../app-link/hub-tools/seams.ts';
import { importAccessFor } from '../imports/tool-access.ts';
import { callerOf } from '../memory/engine.ts';
import { documentsDb } from '../memory/documents/repo.ts';
import { createCrossProjectToolSet, crossProjectAccess } from '../code/cross-project/tools.ts';
import { ProjectDocumentsService } from '../memory/documents/service.ts';
import { documentToolSet } from '../memory/documents/tools.ts';
import { projectIdsFromMembership } from '../memory/project-membership.ts';
import { previewAccessFor } from '../previews/access-port.ts';
import { choicesOf, previewsOf } from '../previews/module.ts';
import { secretNamesAccess } from '../project-secrets/tool-access.ts';
import { runsToolAccess } from '../runs/tool-access.ts';
import { sshTargetsOf } from '../ssh-targets/module.ts';
import { sshToolAccess } from '../ssh-targets/tool-port.ts';
import { createMatrixToolSet, matrixToolAccess } from '../test-matrices/tools.ts';
import { projectSwitches, qualityArmOf } from '../quality/wiring.ts';
import { reproFirstFor, reproToolAccess } from '../repro-first/access.ts';
import { testGuardFor } from '../test-guard/access.ts';
import { testFollowAccess } from '../test-guard/follow.ts';
import { testChangeAccess } from '../tests-first/test-changes.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { createInstallAccess, type InstallAccessDeps } from './install-access.ts';
import { createWebAccess } from './web-access.ts';

export interface SessionToolDeps {
  /** Null: no search provider is configured and the web tools are not offered at all (find_tools says so). */
  readonly web: WebAccessDeps | null;
  readonly installs: InstallAccessDeps | null;
  /** True for a sandbox host or a leased machine; the server decides from the host's own announcement. */
  readonly isSandboxHost: WrittenToolOptions['isSandboxHost'];
  /** The project folder written tools are saved under (the server's APP_FOLDER). */
  readonly appFolder: WrittenToolOptions['appFolder'];
}

export function sessionToolSets(deps: SessionToolDeps, reservedNames: () => ReadonlySet<string>) {
  const written = createWrittenTools({
    appFolder: deps.appFolder,
    isSandboxHost: deps.isSandboxHost,
    reservedNames,
  });
  const extra: ToolSet[] = [written.toolset];
  if (deps.web !== null) extra.push(createWebToolSet(createWebAccess(deps.web)));
  if (deps.installs !== null) extra.push(createInstallToolSet(createInstallAccess(deps.installs)));
  return { extraToolSets: extra, sessionTools: written.sessionTools };
}

/**
 * The server's own tool sets for one person's session (A3.14, A2c.6, A2d.9, A4.3, A5.14, A2b.12, A2b.2, A6.1): each
 * folder's host side is a module of this server, acting as `principal` in their own tenant, so a tool refuses the
 * agent exactly where the matching screen refuses the person. A set whose module is absent from this build (no
 * previews, no SSH targets) is simply not offered. The extra sets' folders are offered beside the profile's
 * (`createRuntime`), so none needs a line in the code profile's `toolFolders`.
 *
 *   secrets          list_project_secrets: the names a command receives (never a value)
 *   previews         open_preview, publish_build, list_builds, propose_choices
 *   imports          import_project, reimport_project, get_import_job
 *   plugin-stage     list_plugin_packages, stage_plugin_in_autohub (P.12; the stage asks first)
 *   autohub          autohub_list_tools, autohub_call_tool, autohub_stage_front_page (hub API 2.3: only while the
 *                    link agreed it; a write only parks a proposal, the stage asks first, the person's card decides)
 *   runs             start_test_run, get_test_run
 *   matrices         start_test_matrix, get_test_matrix, accept_test_matrix_cell
 *   capability-gaps  report_missing_tool; report_issue (offered always: posted in the coordination room)
 *   questions        ask_later
 *   timers           set_timer, list_timers, cancel_timer: a chat's timers (../schedules/timer-access.ts)
 *   working-project  work_in_project: a chat with no project works in one of the person's projects, or none
 *   panels           show_panel: opens or closes one of the chat's panels on the person's open page
 *   own-lane         work_in_own_lane: the chat's agent moves its chat into its own lane (../sessions/own-lane-tool.ts)
 *   memory           read_project_document, update_project_document
 *   canvas           write_document: a chat's reply writes the document beside the chat (../documents/tools.ts)
 *   test-guard       propose_test_change, list_test_changes; submit_repro, could_not_reproduce, get_repro (round
 *                    two, lane TESTS; left out under a benchmark arm that turns their switch off; not lent to Claude Code)
 *   test-follow      declare_test_update: tests that pin a behaviour the person asked to change follow it (lent to
 *                    Claude Code too; refused while the project's `testsFollowRequest` switch is off)
 *   ssh              the SSH targets' tools
 *   acceptance       get_acceptance, mark_passing, propose_acceptance_change (A5.46: the run is the server's)
 */
export function serverToolSets(services: AppServices, principal: Principal): readonly ToolSet[] {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const sets: ToolSet[] = [
    createSecretsToolSet(secretNamesAccess(services, principal)),
    createImportToolSet(importAccessFor(services, principal)),
    createPluginStageToolSet(pluginStageAccessFor(services), { asksFirst: pluginStageSeams.askFirst() }),
    createAutohubToolSet(autohubAccessFor(services), {
      planRefusesWrites: hubCardSeams.planRefusesWrites(),
      stageAsksFirst: hubCardSeams.stageAsksFirst(),
    }),
    createRunsToolSet(runsToolAccess(services, principal)),
    createMatrixToolSet(matrixToolAccess(services, principal)),
    createCapabilityGapsToolSet(capabilityGapSink(services, principal), issueReportSink(services, principal)),
    createQuestionToolSet(questionSink(services, owner)),
    // The chat's agent moves its chat into its own lane (2026-12-11).
    createOwnLaneToolSet(ownLaneAccess(services, principal)),
    // A chat's timers (2026-12-11): set_timer, list_timers, cancel_timer (../schedules/timers.ts).
    ...(modulesRun(services, ['schedules']) ? [createTimerToolSet(timerAccess(services, principal))] : []),
    // The chat's panels (2026-12-11): the page applies the call.
    createPanelToolSet({ projectless: (session) => isChatsContainer(services, session.projectId) }),
    // A chat with no project works in any project the person can (2026-12-11: "literally do everything").
    createWorkingProjectToolSet(workingProjectAccess(services, principal)),
    // The canvas's documents (engine-documents-assistants): a reply writes the document beside the chat.
    ...(modulesRun(services, ['documents']) ? [createCanvasToolSet(services, principal)] : []),
  ];
  // Round two, lane TESTS (A5.45): the person's card for a test change, and a bug fix's repro; each refuses while its
  // switch is off for the project (server/features/quality/lanes/tests.ts). A benchmark arm that turns a switch off
  // leaves its tools out altogether, so that arm's model sees the tool list as it was before round two.
  const arm = qualityArmOf(services)?.switches ?? {};
  if (arm.testProtect !== false) {
    sets.push(
      createTestChangeToolSet(
        testChangeAccess(
          services,
          principal,
          async (projectId) => (await projectSwitches(services, principal, projectId)).testProtect,
          (sessionId) => testGuardFor(services, principal).testGlobs(sessionId),
        ),
      ),
      createTestFollowToolSet(testFollowAccess(services, principal)),
    );
  }
  if (arm.reproFirst !== false && modulesRun(services, ['repro-first'])) {
    sets.push(
      createReproToolSet(
        reproToolAccess(
          () => reproFirstFor(services, principal),
          async (session) => (await projectSwitches(services, principal, session.projectId, session.id)).reproFirst,
        ),
      ),
    );
  }
  const previews = previewsOf(services);
  const choices = choicesOf(services);
  if (previews !== undefined && choices !== undefined) {
    sets.push(createPreviewToolSet(previewAccessFor(services, principal, previews, choices)));
  }
  const orgId = principal.org?.id;
  if (orgId !== undefined) {
    // The documents are seen by exactly the people who see the project's notes (the memory visibility filter).
    sets.push(
      documentToolSet({
        service: () => Promise.resolve(new ProjectDocumentsService(documentsDb(services.db), orgId, services.now)),
        callerOf: async () => callerOf(principal, await projectIdsFromMembership(principal, services)),
      }),
    );
  }
  // Reads of the person's OTHER projects (../code/cross-project/tools.ts): list, knowledge, files, documents.
  sets.push(createCrossProjectToolSet(crossProjectAccess(services, principal)));
  const ssh = sshTargetsOf(services);
  if (ssh !== undefined) sets.push(createSshToolSet(sshToolAccess(services, principal, ssh)));
  const acceptance = acceptanceToolAccess(services, principal);
  if (acceptance !== null) sets.push(createAcceptanceToolSet(acceptance));
  // The project's linked databases and deployments (../databases/tools.ts): reads, and cards for every change.
  if (modulesRun(services, ['databases'])) sets.push(createDatabasesToolSet(services, principal));
  return sets;
}

export { createInstallAccess, createWebAccess };
export { governedWebToolSets } from '../governance/web.ts';
