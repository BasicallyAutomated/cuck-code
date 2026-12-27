/**
 * Shadow mode for automations (A5.11; DESIGN.md › Harness ideas › Working unattended 9; both modes): a new trigger
 * starts in shadow, deciding but making nothing, and records what it would have made beside what people did; only a
 * person promotes it. The rules are ./shadow.ts; the triggers' executor goes through ./gate.ts (registered here, so
 * this module comes after the triggers); the endpoints are ./routes.ts. Docs: docs/architecture/shadow-mode.md. Proof:
 * ./verify-shadow-mode.test.ts (the registered module on SQLite).
 */
import { defineModule } from '../../core/module.ts';
import { configureTriggers } from '../triggers/state.ts';
import { shadowGate } from './gate.ts';
import { shadowRoutes } from './routes.ts';

export const shadowModule = defineModule({
  id: 'shadow',
  migrations: new URL('./migrations/', import.meta.url),
  routes: shadowRoutes,
  http(_app, services) {
    configureTriggers(services, { gate: shadowGate(services) });
  },
});
