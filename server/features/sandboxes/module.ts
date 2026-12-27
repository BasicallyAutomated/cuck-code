/**
 * The sandboxes module: the hub's end of the sandbox runners (runner/README.md). Runners dial in on
 * `/v1/runner/link` (./link.ts: mutual HMAC, sealed frames); other modules get sandboxes through
 * `sandboxesOf(services)` (./service.ts), which admits each one through the fleet's reservation first.
 * No contract endpoint of its own in W1: the `code` module (A1.13) is its first caller.
 *
 * Removing it: delete this folder and its line in server/features/index.ts; runners can no longer connect.
 */
import { defineModule, type AppServices } from '../../core/module.ts';
import { fleetOf } from '../fleet/module.ts';
import { attachRunnerLink } from './link.ts';
import { SandboxService } from './service.ts';

const services = new WeakMap<AppServices, SandboxService>();

/** The sandboxes of this app (undefined before the server is ready). */
export const sandboxesOf = (app: AppServices): SandboxService | undefined => services.get(app);

export const sandboxesModule = defineModule({
  id: 'sandboxes',
  http(fastify, app) {
    let sandboxes: SandboxService | undefined;
    fastify.addHook('onReady', () => {
      const fleet = fleetOf(app);
      if (fleet === undefined)
        return Promise.reject(new Error('the sandboxes module needs the fleet module before it'));
      sandboxes = new SandboxService(fleet, app.config.FLEET_HUB_RUNNER_ID);
      services.set(app, sandboxes);
      return Promise.resolve();
    });
    fastify.addHook('preClose', () => {
      services.delete(app);
      return Promise.resolve();
    });
    attachRunnerLink(fastify, {
      secretFor: (runnerId) => app.config.RUNNER_SECRETS[runnerId],
      connected: (connection) => {
        if (sandboxes === undefined) {
          connection.close(1013, 'not ready');
          return;
        }
        sandboxes.connected(connection).catch((error: unknown) => {
          app.log.warn({ err: error, runnerId: connection.runnerId }, 'runner link: could not register the runner');
          connection.close(1011, 'registration failed');
        });
      },
      disconnected: (connection) => sandboxes?.disconnected(connection),
      event: (connection, event) => sandboxes?.event(connection, event),
      stream: (connection, stream) => sandboxes?.stream(connection, stream),
      egress: (connection, frame) => {
        sandboxes?.egress(connection, frame);
      },
      log: app.log,
    });
  },
});
