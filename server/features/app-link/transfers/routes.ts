/** The app's own route for Publish to AutoHUB (P.9): a hub refusal as this app's own error, like the P.5 picker's. */
import { AppLinkError } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkPublished, AppLinkPublishState } from '../../../../src/api/contract/app-link.ts';
import { conflict, HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { RemoteRefusal } from '../remote.ts';
import { BuildRefusal } from './build.ts';
import { latestPublishOf } from './outcomes.ts';
import { publishFromApp } from './publish.ts';

export async function publishRoute(
  services: AppServices,
  projectId: string,
  title: string,
  options: { readonly network?: boolean; readonly businessId?: string } = {},
): Promise<AppLinkPublished> {
  try {
    return { projectId, ...(await publishFromApp(services, projectId, title, options)) };
  } catch (error) {
    if (error instanceof BuildRefusal) throw conflict(error.message);
    if (error instanceof RemoteRefusal) throw conflict(error.message);
    if (error instanceof AppLinkError) {
      if (error.status === 404 && error.detail['code'] === 'not_found')
        throw new HttpError('unavailable', 'The hub cannot publish builds yet (it has no route for it).');
      // The hub's own words (the dialog reads its reason and the organizations from the kept refusal, ./outcomes.ts).
      if (error.status >= 400 && error.status < 500) throw conflict(`The hub refused to publish: ${error.message}`);
    }
    throw error instanceof HttpError
      ? error
      : new HttpError('unavailable', 'The hub could not be reached.', { retryable: true });
  }
}

/** The project's newest publish, as the dialog shows it (from the database: a relaunch still answers). */
export async function publishProgress(services: AppServices, projectId: string): Promise<AppLinkPublishState> {
  const row = await latestPublishOf(services.db, projectId);
  if (row === undefined) return { publish: null };
  const base = { projectId, publishId: row.publishId };
  const status = row.status;
  return {
    publish:
      status.state === 'building'
        ? {
            ...base,
            state: 'building',
            phase: status.phase,
            piecesSent: status.piecesSent,
            piecesTotal: status.piecesTotal,
            code: null,
            message: null,
          }
        : status.state === 'delivered'
          ? { ...base, state: 'delivered', phase: 'done', piecesSent: 0, piecesTotal: 0, code: null, message: null }
          : {
              ...base,
              state: 'failed',
              phase: 'building',
              piecesSent: 0,
              piecesTotal: 0,
              code: status.code,
              message: status.message,
              ...(status.organizations === undefined ? {} : { organizations: status.organizations }),
            },
  };
}
