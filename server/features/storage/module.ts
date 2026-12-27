/**
 * The storage module (A1.5): where coding projects' bytes live and how much of it an organisation or a person may
 * use. The projects module and the code module call it; a server admin reads and sets the limits through its
 * endpoints (Admin › Storage limits):
 *
 *   ./root.ts    PROJECTS_ROOT, each project's folder, and every path resolved by real path inside it
 *   ./limits.ts  the two limits (organisation, person), usage measured from the folders, `assertFits`
 *   ./routes.ts  the endpoints (src/api/contract/storage-limits.ts: list, set, clear; `server.limits.manage`)
 *
 * It runs in both modes (its migration is in the shared subset): local mode's one person has a root too.
 */
import { defineModule, type AppServices } from '../../core/module.ts';
import { resolveRoot } from './root.ts';
import { storageLimitRoutes } from './routes.ts';
import { uploadLimitRoutes } from './upload-limits.ts';

export const storageModule = defineModule({
  id: 'storage',
  migrations: new URL('./migrations/', import.meta.url),
  routes: (routes, services) => {
    storageLimitRoutes(routes, services);
    uploadLimitRoutes(routes, services);
  },
});

/** The configured projects root as a real path (created when missing). */
export const projectsRoot = (services: Pick<AppServices, 'config'>): Promise<string> =>
  resolveRoot(services.config.PROJECTS_ROOT);
