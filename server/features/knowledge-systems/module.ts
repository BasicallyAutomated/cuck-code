/**
 * The systems of a project's knowledge (docs/architecture/knowledge-systems.md; src/api/contract/knowledge-index.ts):
 * the catalogue's endpoints (list, save, confirm / ignore, merge, delete, a file's systems, detect again); a change
 * queues the index's one tag job (../knowledge-bases/systems-hook.ts › enqueueTagSystems, `full`). The systems
 * themselves, their detection and tagging, and the symbols live
 * with the index in ../knowledge-bases (systems/, symbols/); the index calls them through ../knowledge-bases/
 * systems-hook.ts. The system-aware agent tools are in the `knowledge-bases` tool folder (../knowledge-bases/tools).
 *
 * Removing it: delete this folder and its line in server/features/index.ts. The index then keeps its systems as they
 * are (nobody can edit them) and a catalogue change is no longer possible.
 */
import { defineModule } from '../../core/module.ts';
import { registerSystemRoutes } from '../knowledge-bases/systems/routes.ts';

export const knowledgeSystemsModule = defineModule({
  id: 'knowledge-systems',
  routes: registerSystemRoutes,
});
