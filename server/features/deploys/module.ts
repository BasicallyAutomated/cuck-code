/**
 * The deploy desk's module (L.9; A3.20, D.5): local mode's app settings for deploys and the desk itself (./local.ts).
 *
 *   GET /v1/deploys/settings   the runner (URL, client id, the secret FILE's path, never the secret) and the targets
 *                              this app may ask for; whether a deploy is open
 *   PUT /v1/deploys/settings   replaces them (refused while a deploy is open)
 *   GET /v1/deploys/status     the open deploy (D.7: an update of this app names both builds) and whether the
 *                              sessions are held; what a page's "updating" line reads
 *   POST /v1/deploys/release   a person lets the sessions go on after an update that needs one (it cannot be followed
 *                              to its end); only with the person's press key (core/auth/person-press.ts); 409 when
 *                              none waits
 *
 * Plain routes beside the contract, like the LAN page's (../lan/module.ts): the desktop app's own settings, answered
 * only to a request that passes the local guard AND comes from a loopback peer (a phone on the LAN page never changes
 * where the app deploys). The desk starts when the app is ready (`recover()`: an open deploy found on disk is followed
 * to its end). The old hosted build wires the desk in the engine service instead (../engine/service/engine-service.ts), so the
 * module does nothing there.
 *
 * Removing it: delete this folder's module and its line in server/features/index.ts (LOCAL_MODULES).
 */
import { carriesPersonPress } from '../../core/auth/person-press.ts';
import { isLoopbackPeer } from '../../core/lan/network.ts';
import { defineModule } from '../../core/module.ts';
import { localRequestAllowed } from '../auth/local.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { plantTurnNotesSource, type TurnNotesSource } from '../sessions/turn-notes.ts';
import { deploysOf, DeploySettingsError, parseDeploySettings } from './local.ts';

/** A deploy's outcome told while no turn of its session ran reaches that session's next turn (./notes.ts). */
const NEXT_TURN_NOTES = {
  peek: (services, sessionId) =>
    moduleRuns(services, 'deploys')
      ? deploysOf(services).notes().nextTurn.peek(services, sessionId)
      : Promise.resolve([]),
  delivered: (services, ids) =>
    moduleRuns(services, 'deploys') ? deploysOf(services).notes().nextTurn.delivered(services, ids) : Promise.resolve(),
} satisfies TurnNotesSource;

export const deploysModule = defineModule({
  id: 'deploys',
  http(app, services) {
    plantTurnNotesSource('deploys', NEXT_TURN_NOTES);
    const guard = (request: {
      headers: Parameters<typeof localRequestAllowed>[0];
      socket: { remoteAddress?: string | undefined };
    }) =>
      services.config.LOCAL_TOKEN !== undefined &&
      isLoopbackPeer(request.socket.remoteAddress) &&
      localRequestAllowed(request.headers, services.config.LOCAL_TOKEN);
    const view = () => {
      const desk = deploysOf(services);
      return { ...desk.settings(), open: desk.status()?.open ?? null };
    };
    app.addHook('onReady', () => {
      deploysOf(services);
      return Promise.resolve();
    });
    app.addHook('preClose', async () => {
      await deploysOf(services).close();
    });
    app.get('/v1/deploys/settings', (request, reply) => {
      if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
      return reply.send(view());
    });
    app.get('/v1/deploys/status', (request, reply) => {
      if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
      const desk = deploysOf(services);
      const open = desk.status()?.open ?? null;
      return reply.send({
        sessionsHeld: desk.sessionsHeld(),
        open:
          open === null
            ? null
            : {
                targetId: open.targetId,
                version: open.version,
                phase: open.phase,
                outcome: open.outcome,
                from: open.self?.from ?? null,
                to: open.self?.to ?? null,
                needsPerson: open.outcome === 'needs_person',
              },
      });
    });
    app.post('/v1/deploys/release', async (request, reply) => {
      if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
      // Only the person lets held sessions go on (their press key: the app's window or the signed-in LAN page).
      if (!carriesPersonPress(request.headers))
        return reply.code(403).send({
          error: 'forbidden',
          message: 'Release the sessions in the app’s window or on the signed-in page: this client cannot.',
        });
      const released = await deploysOf(services).release('the person (POST /v1/deploys/release)');
      return released
        ? reply.send({ released: true })
        : reply.code(409).send({ error: 'conflict', message: 'no deploy waits for a person' });
    });
    app.put('/v1/deploys/settings', async (request, reply) => {
      if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
      try {
        await deploysOf(services).update(parseDeploySettings(request.body));
        return await reply.send(view());
      } catch (error) {
        if (error instanceof DeploySettingsError)
          return reply.code(error.message.startsWith('a deploy is open') ? 409 : 400).send({
            error: 'validation',
            message: error.message,
          });
        if (error instanceof Error && /secret|ENOENT|chmod|too short/.test(error.message))
          return reply.code(400).send({ error: 'validation', message: 'runner.secretFile: unreadable, or not 0600' });
        throw error;
      }
    });
  },
});
