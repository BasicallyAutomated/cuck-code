# Shadow mode for automations (A5.11)

A new automation starts in **shadow** (`server/features/shadow/shadow.ts`). For each event it decides what it would do and
records that; the effect port (the only way an automation changes anything) is never called. What people actually did about
the same event is recorded beside it (`recordActual`), and the report lists each event as `same`, `differs`, `would-only` or
`actual-only`, with the share of events where it would have done what people did.

Only a **person** promotes it to live (`promote`): a session, another automation or the system is refused, and so is a
promotion with nothing observed. After promotion the automation acts.

**Wired (both modes)**: `shadowModule` (`server/features/shadow/module.ts`, after the triggers) registers the gate the
triggers' executor goes through (`server/features/triggers/executor.ts`, `state.ts` › `AutomationGate`):

- a new trigger starts in shadow (`CreateCodeTriggerRequest.startIn`, default `shadow`; `live` is the creating person's
  choice, recorded as their promotion);
- in shadow its session runs in Plan mode, and its outputs go to `handleEvent`, whose effect port (making the outputs) is
  never called: they are recorded in `automation_shadow_events` as what it would have made;
- a trigger with no shadow row acts (made before shadow mode, or where it does not run).

Endpoints (`src/api/contract/shadow.ts`): `getCodeShadowReports` (a project's automations with their reports),
`recordCodeShadowActual` (what people did about one event), `promoteCodeTrigger` (the signed-in person).
The Shadow tab is `src/features/code/views/shadow`. <!-- feature: code -->

Proof: `server/features/shadow/verify-shadow-mode.test.ts` (the registered modules on SQLite with signed webhooks: no
output in shadow, Plan mode for its session, the comparison, promotion by a person only, live from creation; mutants
`acts-in-shadow`, `ungated` and `anyone-promotes` caught), plus `node scripts/verify/shadow-mode.ts` and `tests/node/shadow/`.
