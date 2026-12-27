/** The trail and block ports of web access for one person, and the hub's own hostnames (./web.ts builds the tools). */
import { sql } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import type { WebBlockPort, EgressTrailPort } from '../../core/net/web-search.ts';
import { blockRefusal } from './rules.ts';
import { loadBlocks, recordTrail } from './store.ts';

interface SessionPlace {
  readonly projectId: string | null;
  readonly subagent: boolean;
}

/** The trail and block ports for one person (each request names its session; the session names its project). */
export function governedWebPorts(
  services: AppServices,
  principal: Principal,
): { readonly trail: EgressTrailPort; readonly blocks: WebBlockPort } {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const places = new Map<string, Promise<SessionPlace>>();
  const placeOf = (sessionId: string | null): Promise<SessionPlace> => {
    if (sessionId === null) return Promise.resolve({ projectId: null, subagent: false });
    let found = places.get(sessionId);
    if (found === undefined) {
      found = withTenant(services.db, tenant, async (db) => {
        const rows = await sql<{ project_id: string; parent_id: string | null }>`
          select cast(project_id as text) as project_id, cast(parent_id as text) as parent_id from agent_sessions
           where cast(id as text) = ${sessionId}`.execute(db);
        const row = rows.rows[0];
        return { projectId: row?.project_id ?? null, subagent: (row?.parent_id ?? null) !== null };
      }).catch(() => ({ projectId: null, subagent: false }));
      places.set(sessionId, found);
    }
    return found;
  };
  return {
    trail: {
      async record(entry) {
        const place = await placeOf(entry.sessionId);
        await withTenant(services.db, tenant, (db) =>
          recordTrail(
            db,
            [
              {
                orgId: tenant.orgId,
                userId: tenant.userId,
                projectId: place.projectId,
                surface: place.subagent ? 'subagent' : 'session',
                surfaceId: entry.sessionId,
                sessionId: entry.sessionId,
                destinationKind: entry.kind === 'search' ? 'web-search' : 'web-page',
                destination: entry.host,
                outcome: entry.outcome === 'ok' ? 'sent' : entry.outcome,
                detail: entry.status === null ? null : `HTTP ${String(entry.status)}`,
                bytes: entry.bytes,
                at: new Date(entry.at),
              },
            ],
            (error) => {
              services.log.error({ err: error }, 'data trail: a web request could not be recorded');
            },
          ),
        );
      },
    },
    blocks: {
      async refusal(request, sessionId) {
        const place = await placeOf(sessionId);
        const blocks = await withTenant(services.db, tenant, (db) =>
          loadBlocks(db, { orgId: tenant.orgId, projectId: place.projectId }),
        );
        return blockRefusal(
          blocks,
          request.kind === 'search' ? { kind: 'web-search' } : { kind: 'web-page', host: request.host },
        );
      },
    },
  };
}

/** The hub's own hostnames (a page read never lands on them): PUBLIC_URL's. */
export function hubHostsOf(services: AppServices): readonly string[] {
  const url = services.config.PUBLIC_URL;
  return url !== undefined && URL.canParse(url) ? [new URL(url).hostname] : [];
}
