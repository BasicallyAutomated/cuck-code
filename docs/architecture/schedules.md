# Scheduled and looping tasks (A5.5)

Two ways to repeat work, and one rule: the HOST owns the maximums.

- **`/loop`** (`server/features/schedules/loop.ts`) repeats a prompt in a session until a condition holds or a count is reached:
  `/loop [N times] [until <condition>:] <prompt>`. The count is clamped to `HARD_MAX_ITERATIONS` (25) whatever is asked; with no
  count the default is 10. After every run the condition is asked; a failed run, a cancel or the maximum ends the loop and the
  result says which (`condition`, `max`, `cancelled`, `failed`).
- **Schedules** (`cron.ts`, `service.ts`) are rows the SERVER settles on its tick, so they fire while the person's machine is
  off. A schedule is a five-field cron expression read in a UTC offset, optionally held to business hours (days and a from/to
  hour in that offset; a slot outside them does not exist). Like the triggers' slots, a schedule fires only for the LATEST
  passed slot after downtime, never for the slots it slept through and never for one from before it existed. A slot is claimed
  with a compare-and-swap on the last fired slot before its run is queued, and the run's key repeats it, so two servers
  ticking together queue one run. The run is queued AS the owner; the work queue re-resolves what they may do.
- **The tools** (`packages/agent-runtime/src/tools/schedule`): `schedule_create`, `schedule_list`, `schedule_cancel`, offered
  only where a host supplies the `SchedulePort` (`createScheduleToolSet`, passed in `extraToolSets`).

**Wired**: `schedulesModule` (`server/features/schedules/module.ts`, in `LOCAL_MODULES`,
after the triggers).

- **Store and sink**: `code_schedules` and `code_schedule_runs` (both dialects). Each schedule's claim, its run row and its
  queued run commit in ONE transaction (`store.ts` › `within`). The queued run is an `automation_step` with the step
  `schedule-start`; `executor.ts` takes those steps and hands every other step to the triggers' executor. A `prompt`
  schedule starts a new session in its mode (Plan, Manual or Auto-edit) and queues its turn, keyed by the run; any other
  kind runs the action its module registered (`setScheduleAction`: the dependency watch, A5.12).
- **Endpoints** (`src/api/contract/schedules.ts`): `getCodeSchedules`, `createCodeSchedule`, `deleteCodeSchedule`, and
  `getCodeSessionLoop`, `startCodeSessionLoop`, `stopCodeSessionLoop`.
  The Schedules tab is `src/features/code/views/schedules`. <!-- feature: code -->
- **`/loop`** (`/edging`) in the composer posts the text; the app parses it and clamps it (`loops.ts`). Each run is one of
  the session's own turns. With `until`, each run's prompt asks the agent to end its reply with `LOOP-DONE` once the
  condition holds. Loops live in the process: a relaunch ends them.
- **The tools** come from the runtime's `schedules` port (`packages/agent-runtime/src/ports.ts`; `createRuntime` adds the
  set exactly when a host gives one; `tool-port.ts` here). A schedule a session makes runs in the session's mode, held to
  Auto-edit at most.

Proof: `server/features/schedules/verify-schedules.test.ts` (the registered module on SQLite: once per slot with no
client, the latest slot after downtime, the tools from the port, `/loop` at its condition and at 25; mutants `claimed`
and `catch-up` caught), plus `node scripts/verify/schedules.ts` (the pure rules, three mutants) and `tests/node/schedules/`.
