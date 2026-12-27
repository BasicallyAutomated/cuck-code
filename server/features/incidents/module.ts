/**
 * Incidents (A4b.9; DESIGN § Further ideas › Filling gaps 8). The rules: ./service.ts and ./guard.ts.
 *
 *   listCodeIncidents       a project's incidents (whoever can see it), or every target's (a server admin)
 *   rollbackCodeIncident    one-click rollback through the deploy runner (whoever may work in the project)
 *   resolveCodeIncident     closes it with a note
 *   POST /v1/deploys/incidents/alerts   the runner's and the watchdog's HTTP alert channel (a bearer token, not a
 *                                       session); an alert naming a job opens or adds to that job's incident
 *   a tick every 30 s       opens an incident for every job whose health gate failed, and follows open ones
 *
 * Both modes (L.9): the old hosted build reads the runner from the environment, local mode from the app's deploy settings
 * (../deploys/local.ts). Inert (no tick, alerts refused 503, lists say `runnerConfigured: false`) with no runner.
 */
import { timingSafeEqual } from 'node:crypto';
import * as z from 'zod';
import {
  codeIncidentListSchema,
  codeIncidentQuerySchema,
  codeIncidentSchema,
  resolveCodeIncidentRequestSchema,
} from '../../../src/api/worker/http/incidents.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { deploysOf } from '../deploys/local.ts';
import { alertTokenFromEnv, httpRunner, type RunnerLink } from './runner.ts';
import { ingestAlert, syncIncidents } from './open.ts';
import { listIncidents, resolveIncident, rollbackIncident } from './service.ts';
import { localRoutes } from '../../core/http/local-routes.ts';

const TICK_MS = 30_000;
const ALERT_PATH = '/v1/deploys/incidents/alerts';

/** This app's runner link: the app's deploy settings, read at every call (the person may change them). */
export function linkOf(services: AppServices): RunnerLink | null {
  const runner = deploysOf(services).runner();
  return runner === null ? null : { runner: httpRunner(runner), alertToken: alertTokenFromEnv() };
}

const alertSchema = z.object({
  severity: z.enum(['info', 'warning', 'critical']),
  title: z.string().min(1).max(300),
  body: z.string().max(4000),
  source: z.string().min(1).max(200),
  targetId: z.string().max(40).nullable(),
  jobId: z.string().max(64).nullable(),
  at: z.string().max(40).optional(),
});

function bearerMatches(header: string | undefined, token: string): boolean {
  const presented = Buffer.from(header ?? '');
  const wanted = Buffer.from(`Bearer ${token}`);
  return presented.length === wanted.length && timingSafeEqual(presented, wanted);
}

export const incidentsModule = defineModule({
  id: 'incidents',
  migrations: new URL('./migrations/', import.meta.url),
  routes(base, services) {
    // On the system handle (../../core/http/local-routes.ts): a rollback's trail commits on its own though the request
    // then fails, and the runner is asked with no transaction holding the one SQLite connection.
    const routes = localRoutes(base, services);
    routes.add(
      'listCodeIncidents',
      { query: codeIncidentQuerySchema, response: codeIncidentListSchema },
      ({ query, ctx }) => listIncidents(ctx.db, ctx.services, signedIn(ctx), query, linkOf(ctx.services)),
    );
    routes.add(
      'rollbackCodeIncident',
      { response: codeIncidentSchema, rateLimit: { bucket: 'incidents.rollback', limit: 30, windowSeconds: 3600 } },
      ({ path, ctx }) => rollbackIncident(ctx.db, ctx.services, signedIn(ctx), path.incidentId, linkOf(ctx.services)),
    );
    routes.add(
      'resolveCodeIncident',
      { body: resolveCodeIncidentRequestSchema, response: codeIncidentSchema },
      ({ path, body, ctx }) => resolveIncident(ctx.db, ctx.services, signedIn(ctx), path.incidentId, body.note),
    );
  },
  http(app, services) {
    app.post(ALERT_PATH, async (request, reply) => {
      const link = linkOf(services);
      if (link?.alertToken == null) return reply.code(503).send({ accepted: false });
      if (!bearerMatches(request.headers.authorization, link.alertToken))
        return reply.code(401).send({ accepted: false });
      const parsed = alertSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ accepted: false });
      try {
        const incidentId = await ingestAlert(services, link, parsed.data);
        return await reply.code(202).send({ accepted: true, incidentId });
      } catch (error) {
        services.log.warn({ err: error }, 'incidents: an alert could not be matched to its job');
        // Not taken: the channel's outbox retries it with backoff.
        return reply.code(502).send({ accepted: false });
      }
    });
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        const link = linkOf(services);
        if (link === null) return;
        syncIncidents(services, link).catch((error: unknown) => {
          services.log.warn({ err: error }, 'incidents: could not read the deploy runner');
        });
      }, TICK_MS);
      tick.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      clearInterval(tick);
      return Promise.resolve();
    });
  },
});
