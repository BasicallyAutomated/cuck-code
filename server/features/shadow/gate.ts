/**
 * Shadow mode applied to the triggers (A5.11): the `AutomationGate` the triggers' executor goes through
 * (../triggers/state.ts). A new trigger's row records where it starts; for each firing the outputs are decided as
 * effects (./effects.ts) and handed to the pure service's `handleEvent`, whose EFFECT PORT is the only thing that makes
 * them: live, it makes them; in shadow, it is never called and the effects are recorded as what would have happened.
 */
import type { AppServices } from '../../core/module.ts';
import type { AutomationGate } from '../triggers/state.ts';
import { effectsOf } from './effects.ts';
import { createAutomation, handleEvent, type ShadowDeps } from './shadow.ts';
import { shadowOf } from './state.ts';
import { dbShadowStore } from './store.ts';

export function shadowGate(services: AppServices): AutomationGate {
  const now = (): number => services.now().getTime();
  const depsFor = (userId: string, make: () => Promise<void>): ShadowDeps => {
    const decide = shadowOf(services).decide;
    return {
      store: dbShadowStore(services.db, userId, () => services.now()),
      effects: { apply: () => make() },
      now,
      ...(decide === undefined ? {} : { decide }),
    };
  };
  return {
    async created(trx, trigger, startIn, by) {
      const store = dbShadowStore(trx, trigger.user_id, () => services.now());
      const deps: ShadowDeps = { store, effects: { apply: () => Promise.resolve() }, now };
      const made = await createAutomation(deps, trigger.id, trigger.project_id);
      // A person creating it live chose that: it is recorded as their promotion.
      if (startIn === 'live') await store.put({ ...made, mode: 'live', promotedBy: by.userId, promotedAt: now() });
    },
    async acts(trigger) {
      const found = await dbShadowStore(services.db, trigger.user_id, () => services.now()).get(trigger.id);
      const acts = shadowOf(services).decide?.acts ?? ((mode) => mode === 'live');
      return found === null || acts(found.mode);
    },
    async outputs(trigger, firing, outputs, make) {
      const deps = depsFor(trigger.user_id, make);
      if ((await deps.store.get(trigger.id)) === null) {
        await make();
        return;
      }
      await handleEvent(deps, trigger.id, firing.event_key, () => effectsOf(trigger, outputs));
    },
  };
}
