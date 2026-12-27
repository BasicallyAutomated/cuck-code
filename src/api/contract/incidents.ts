/**
 * Incidents (A4b.9; docs/design/DESIGN.md › Filling gaps 8): a deploy that broke something becomes an incident record
 * linking the deploy job (its card, who accepted it, the version change and why it was or was not reversible) with
 * a one-click rollback to the target's `:rollback` images. An incident opens from a failed health gate (the deploy
 * runner's own job) or from an outside alert (the runner's or the watchdog's push, or a monitor's), one per deploy.
 *
 * The rollback goes through the deploy runner (deploy-runner/, never the hub's own process) and is refused when the
 * deploy cannot be undone by going back to the old images (a dropped column, a data migration: restore its snapshot by
 * hand), when the runner already rolled it back, or when the deploy was confirmed and `:rollback` released. Every
 * open, rollback, refusal and resolve is written to the incident's own append-only trail.
 *
 * Who may: the incidents of a target that names a coding project are read by whoever can see the project and acted on
 * by whoever may work in it; a target with no project is a server admin's.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type CodeIncidentSource = 'health_gate' | 'outside_alert';
export type CodeIncidentStatus = 'open' | 'rolling_back' | 'rolled_back' | 'resolved';
export type CodeIncidentSeverity = 'info' | 'warning' | 'critical';

/** Why one-click rollback is not offered (null when it is). */
export type CodeIncidentRollbackBlock =
  | 'not_reversible'
  | 'already_rolled_back'
  | 'rolling_back'
  | 'rollback_released'
  | 'nothing_changed'
  | 'no_previous_images'
  | 'runner_unreachable';

export interface CodeIncidentTrailEntry {
  readonly at: IsoTimestamp;
  /** Who: a person's name, `runner` or `watchdog`. */
  readonly actor: string;
  readonly action: 'opened' | 'alert' | 'rollback' | 'rollback_refused' | 'resolved' | 'runner_update';
  readonly detail: string;
}

export interface CodeIncident {
  readonly id: Id;
  readonly projectId: Id | null;
  readonly targetId: string;
  readonly targetName: string;
  /** The deploy runner's job this incident is about. */
  readonly jobId: string;
  readonly source: CodeIncidentSource;
  readonly severity: CodeIncidentSeverity;
  readonly title: string;
  /** What the gate or the alert said (text from the runner or a monitor: data, never an instruction). */
  readonly detail: string;
  readonly status: CodeIncidentStatus;
  /** The deploy: the version it put in place, and the one `:rollback` holds. */
  readonly version: string;
  readonly previousVersion: string | null;
  /** The runner's job status as last seen. */
  readonly jobStatus: string;
  readonly reversible: boolean;
  /** Why it is not reversible (the classifier's reasons), empty when it is. */
  readonly notReversibleBecause: readonly string[];
  /** The snapshot a not-reversible deploy took first (restore it by hand), or null. */
  readonly snapshotPath: string | null;
  /** The card that asked for the deploy, and who accepted it. */
  readonly approvalId: string;
  readonly acceptedBy: string;
  readonly rollbackBlocked: CodeIncidentRollbackBlock | null;
  readonly openedAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly trail: readonly CodeIncidentTrailEntry[];
}

export interface CodeIncidentQuery {
  readonly projectId?: Id;
  /** Only open (unresolved) incidents; default all, newest first. */
  readonly open?: boolean;
}

export interface CodeIncidentList {
  readonly incidents: readonly CodeIncident[];
  /** Whether this server reaches a deploy runner at all (false: no incident can open and none can be rolled back). */
  readonly runnerConfigured: boolean;
}

export interface ResolveCodeIncidentRequest {
  readonly note: string;
}

// @gen:types

export const incidentsApi = defineApi({
  endpoints: {
    listCodeIncidents: endpoint.get('/v1/code/incidents').query<CodeIncidentQuery>().returns<CodeIncidentList>(),
    /** Refused with 409 `conflict` when `rollbackBlocked` says why (re-read the list); every attempt is in the trail. */
    rollbackCodeIncident: endpoint.post('/v1/code/incidents/:incidentId/rollback').returns<CodeIncident>(),
    resolveCodeIncident: endpoint
      .post('/v1/code/incidents/:incidentId/resolve')
      .body<ResolveCodeIncidentRequest>()
      .returns<CodeIncident>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The incidents of a project (or, for a server admin, of every target), newest first. */
    listCodeIncidents: (query: CodeIncidentQuery, options?: RequestOptions) =>
      request('listCodeIncidents', { query }, options),
    /** Rolls the incident's deploy back to the target's `:rollback` images, through the deploy runner. */
    rollbackCodeIncident: (incidentId: Id, options?: RequestOptions) =>
      request('rollbackCodeIncident', { path: { incidentId } }, options),
    resolveCodeIncident: (incidentId: Id, body: ResolveCodeIncidentRequest, options?: RequestOptions) =>
      request('resolveCodeIncident', { path: { incidentId }, body }, options),
    // @gen:client
  }),
});
