/**
 * Incidents' mock fragment (src/mocks/incidents.mock.ts), kept in memory for the session with the server's rule in
 * miniature: one-click rollback only where `rollbackBlocked` is null (anything else answers `conflict`, as the server
 * does), after which the incident is rolling back; resolve closes it. Both add to the trail.
 */
import type { CodeIncident, incidentsApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  ALERTED_INCIDENT,
  DESTRUCTIVE_INCIDENT,
  GATE_INCIDENT,
  INCIDENT_NOT_FOUND,
  MOCK_INCIDENT_ACTOR,
  createIncidentsMocks,
  rollbackTrailDetail,
} from '../../../mocks/incidents.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createIncidentsMock: MockFeature<typeof incidentsApi> = (mock) => {
  const data = mock.data.endpoints;
  let incidents: CodeIncident[] = [ALERTED_INCIDENT, GATE_INCIDENT, DESTRUCTIVE_INCIDENT];
  const find = (incidentId: string): CodeIncident => {
    const found = incidents.find((incident) => incident.id === incidentId);
    if (found === undefined) throw new ApiFailure(INCIDENT_NOT_FOUND.error);
    return found;
  };
  const put = (next: CodeIncident): CodeIncident => {
    incidents = incidents.map((incident) => (incident.id === next.id ? next : incident));
    return next;
  };
  return {
    listCodeIncidents: ({ query }, ctx) =>
      mock.query('listCodeIncidents', query.projectId, { query }, ctx, data.listCodeIncidents, (mode) => {
        if (mode === 'empty') return data.listCodeIncidents.empty;
        const listed = incidents.filter(
          (incident) =>
            (query.projectId === undefined || incident.projectId === query.projectId) &&
            (query.open !== true || incident.status !== 'resolved'),
        );
        return { incidents: listed, runnerConfigured: true };
      }),
    rollbackCodeIncident: ({ path }, ctx) =>
      mock.mutation('rollbackCodeIncident', path.incidentId, ctx, data.rollbackCodeIncident, () => {
        const incident = find(path.incidentId);
        const at = mock.iso();
        if (incident.rollbackBlocked !== null) {
          put({
            ...incident,
            trail: [
              ...incident.trail,
              { at, actor: MOCK_INCIDENT_ACTOR, action: 'rollback_refused', detail: incident.rollbackBlocked },
            ],
          });
          throw new ApiFailure(data.rollbackCodeIncident.error.error);
        }
        return put({
          ...incident,
          status: 'rolling_back',
          rollbackBlocked: 'rolling_back',
          updatedAt: at,
          trail: [
            ...incident.trail,
            {
              at,
              actor: MOCK_INCIDENT_ACTOR,
              action: 'rollback',
              detail: rollbackTrailDetail(incident.previousVersion),
            },
          ],
        });
      }),
    resolveCodeIncident: ({ path, body }, ctx) =>
      mock.mutation('resolveCodeIncident', path.incidentId, ctx, data.resolveCodeIncident, () => {
        const incident = find(path.incidentId);
        const at = mock.iso();
        return put({
          ...incident,
          status: 'resolved',
          updatedAt: at,
          trail: [...incident.trail, { at, actor: MOCK_INCIDENT_ACTOR, action: 'resolved', detail: body.note }],
        });
      }),
  };
};

export const incidentsMockFragment: MockFragment<typeof incidentsApi> = {
  data: createIncidentsMocks,
  handlers: createIncidentsMock,
};
