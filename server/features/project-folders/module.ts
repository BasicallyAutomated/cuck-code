/**
 * Project folders (A1.21–A1.23; docs/architecture/project-folders.md): each project's one folder and its standard
 * layout, the gate on writes outside it, and the stray files sessions leave outside every project folder.
 *
 *   ./wiring.ts    a session's gate, layout tools and instructions; `endSessionFolders` when it ends
 *   ./service.ts   the board (layout, writes outside, strays), move to project, delete, who may write outside
 *   ./files.ts     the moves on this server's own disk (never following a symlink, never leaving a project)
 *   ./sweep.ts     scratch older than each project's retention, removed every hour
 *   ./folder.ts    where a project's folder is (its readable folder, ./names.ts); ./scratch.ts Scratch projects
 *   ./move.ts      the one-time move to readable folders (L.14), at start; a linked project under AutoHUB/
 *   ./outside-host.ts  local mode's reach outside the project folder (file tools only, under the gate)
 *   ../../../packages/cli/src/local/project-folder-node.ts   the stray watch, real paths, scratch helpers
 *
 * Both modes (its migration is in the shared subset): local mode's projects have folders and strays too.
 */
import {
  moveProjectFolderStrayRequestSchema,
  projectFolderBoardSchema,
  promoteScratchProjectRequestSchema,
  renameProjectFolderRequestSchema,
  scratchCodeSessionSchema,
  scratchProjectListSchema,
  setProjectOutsideWriterRequestSchema,
  startScratchCodeSessionRequestSchema,
} from '../../../src/api/worker/http/project-folders.ts';
import { codeProjectSchema } from '../../../src/api/worker/http/code.ts';
import { listScratchProjects, promoteScratchProject, startScratchSession } from './scratch.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { boardFor, deleteStray, moveStray, renameFolder, setOutsideWriter } from './service.ts';
import { runFolderMove, settleLinkedFolders } from './move.ts';
import { sweepScratch } from './sweep.ts';

const SWEEP_MS = 60 * 60_000;
/** How often a linked project left in its old place (a session was answering) is looked at again. */
const SETTLE_MS = 10_000;

export const projectFoldersModule = defineModule({
  id: 'project-folders',
  migrations: new URL('./migrations/', import.meta.url),
  // The one-time move to readable folders (L.14), before the engine listens.
  afterMigrate: runFolderMove,
  routes(routes) {
    routes.add('getProjectFolderBoard', { response: projectFolderBoardSchema }, ({ path, ctx }) =>
      boardFor(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'moveProjectFolderStray',
      { body: moveProjectFolderStrayRequestSchema, response: projectFolderBoardSchema },
      ({ path, body, ctx }) => moveStray(ctx.db, ctx.services, signedIn(ctx), path.projectId, path.strayId, body),
    );
    routes.add('deleteProjectFolderStray', { response: projectFolderBoardSchema }, ({ path, ctx }) =>
      deleteStray(ctx.db, ctx.services, signedIn(ctx), path.projectId, path.strayId),
    );
    routes.add(
      'setProjectOutsideWriter',
      { body: setProjectOutsideWriterRequestSchema, response: projectFolderBoardSchema },
      ({ path, body, ctx }) =>
        setOutsideWriter(ctx.db, ctx.services, signedIn(ctx), path.projectId, path.userId, body.allowed),
    );
    // Scratch projects (P.20): on the system handle, each step in its own short transaction (./scratch.ts).
    routes.add(
      'startScratchCodeSession',
      { db: 'system', body: startScratchCodeSessionRequestSchema, response: scratchCodeSessionSchema },
      ({ body, ctx }) => startScratchSession(ctx.services, signedIn(ctx), body),
    );
    routes.add('listScratchProjects', { db: 'system', response: scratchProjectListSchema }, ({ ctx }) =>
      listScratchProjects(ctx.services, signedIn(ctx)),
    );
    routes.add(
      'renameProjectFolder',
      { db: 'system', body: renameProjectFolderRequestSchema, response: projectFolderBoardSchema },
      ({ path, body, ctx }) => renameFolder(ctx.services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'promoteScratchProject',
      { db: 'system', body: promoteScratchProjectRequestSchema, response: codeProjectSchema },
      ({ path, body, ctx }) => promoteScratchProject(ctx.services, signedIn(ctx), path.projectId, body),
    );
  },
  http(app, services) {
    let tick: NodeJS.Timeout | undefined;
    let settle: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        sweepScratch(services).then(
          (summary) => {
            if (summary.removed > 0) services.log.info({ ...summary }, 'project-folders: old scratch swept');
          },
          (error: unknown) => {
            services.log.warn({ err: error }, 'project-folders: the scratch sweep failed');
          },
        );
      }, SWEEP_MS);
      tick.unref();
      // A link made while a session answered leaves the folder where it is; it moves as soon as nothing answers.
      settle = setInterval(() => {
        settleLinkedFolders(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'project-folders: settling linked project folders failed');
        });
      }, SETTLE_MS);
      settle.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      clearInterval(tick);
      clearInterval(settle);
      return Promise.resolve();
    });
  },
});
