/** Where a job on the board leads: its session in the Code tab. */
import type { FleetJob } from '../../../api/contract/index.ts';
import { FEATURES } from '../../../../config/features.ts';
import { paths, type PageRouteId } from '../../../app/route-paths.ts';

/** The Code tab's id, checked against FEATURES: a build without the tab (hidden, or feature:remove code) has no links. */
const CODE_TAB = 'code';
const isTab = (id: string): id is PageRouteId => (FEATURES as readonly string[]).includes(id);

/** The Code tab opened on the job's project and session (src/features/code/params.ts names `project`); null without it. */
export function sessionHref(job: Pick<FleetJob, 'projectId' | 'sessionId'>): string | null {
  if (job.sessionId === null || job.projectId === null || !isTab(CODE_TAB)) return null;
  const query = new URLSearchParams({ project: job.projectId, session: job.sessionId });
  return `${paths.route(CODE_TAB)}?${query.toString()}`;
}
