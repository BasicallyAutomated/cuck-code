/**
 * The sandbox egress log (A4b.3): what each project's sandbox asked for through its runner's egress proxy.
 *
 *   listCodeProjectEgress   a project's network setting and its newest requests (whoever can see the project)
 *   the runners' frames     every `egress` frame on the runner link lands in the log (./store.ts)
 *   this machine's proxy    the local sandboxes' own (./local-proxy.ts): the agent's browser, and commands in a
 *                           sandbox without the internet; its lines land in the same log
 *
 * The setting itself is the project's (`CodeProjectSettings.network`, server/features/code), and the code module's
 * workspace hands it to the runner (server/features/code/workspace.ts). Removing this module: delete this folder and
 * its line in server/features/index.ts; sandboxes keep their network rules, and their requests go unrecorded.
 */
import { codeProjectEgressSchema } from '../../../src/api/worker/http/code-egress.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { sandboxesOf } from '../sandboxes/module.ts';
import { localEgressOf } from './local-proxy.ts';
import { projectEgress, record } from './store.ts';

export const sandboxEgressModule = defineModule({
  id: 'sandbox-egress',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('listCodeProjectEgress', { response: codeProjectEgressSchema }, ({ path, ctx }) =>
      projectEgress(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
  },
  http(fastify, app) {
    fastify.addHook('onReady', () => {
      sandboxesOf(app)?.onEgress((runnerId, frame) => {
        record(app, runnerId, frame).catch((error: unknown) => {
          app.log.error({ err: error, runnerId, lines: frame.entries.length }, 'sandbox egress: could not record');
        });
      });
      return Promise.resolve();
    });
    // This machine's own proxy (./local-proxy.ts): its listeners close, and its last log lines are written, with the app.
    fastify.addHook('onClose', async () => {
      await localEgressOf(app)?.close();
    });
  },
});
