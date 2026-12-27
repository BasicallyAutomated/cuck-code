# Incidents

A deploy that broke something becomes an incident: one record per deploy-runner job, linking the deploy (its
card, who accepted it, the version it put in place and the one `:rollback` holds, and whether it can be undone)
with a one-click rollback (DESIGN.md › Further ideas › Filling gaps 8; ledger A4b.9). Both modes (L.9): local mode
reads the runner from the app's deploy settings (`server/features/deploys/local.ts`), keeps the tables in their SQLite
shape (`0002_local_incidents.sql`), and the app's one person acts on a target with no project.

```
deploy runner (deploy-runner/) ──jobs, HMAC──▶ server/features/incidents ◀──bearer token── alert channels
   failed health gate                  │  sync every 30 s                    (runner, watchdog, a monitor)
                                       ▼
                         code_incidents + code_incident_trail ──▶ the Code tab's Incidents panel
                                       │
               one click ──guard──▶ POST /v1/jobs/:id/rollback on the runner (never the server's own process)
```

| Path                                   | What it is                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `server/features/incidents/module.ts`  | The three endpoints, the alert route and the sync tick.                                          |
| `server/features/incidents/service.ts` | List, roll back, resolve.                                                                        |
| `server/features/incidents/open.ts`    | Opening or adding to an incident (alert, sync); the trail.                                       |
| `server/features/incidents/guard.ts`   | Whether the one click is offered, and why not.                                                   |
| `server/features/incidents/runner.ts`  | The runner link (the runner's own HMAC client) and its four settings.                            |
| `src/api/contract/incidents.ts`        | `listCodeIncidents`, `rollbackCodeIncident`, `resolveCodeIncident`.                              |
| `src/features/code/views/incidents/`   | The panel (a lazy chunk), its four states and the confirm before a click. <!-- feature: code --> |
| verify-incidents (archived)            | The server-mode proof (below).                                                                   |

## How one opens

- **A failed health gate.** Every 30 s the server reads the runner's recent jobs; a job rolling back, rolled back
  or failed whose `health-gate` step failed opens an incident (source `health_gate`). The runner's own alert about
  it, when its channel points here, opens the same one sooner.
- **An outside alert.** `POST /v1/deploys/incidents/alerts` takes the alert channels' JSON (the shape in
  docs/deploy-runner.md § Outside alerts), with `Authorization: Bearer <token>`. An alert that names a job opens that
  job's incident, or adds to it (source `outside_alert` unless the job's gate failed). An alert naming no job (the
  watchdog's "the runner has gone quiet") opens nothing. Configure the runner's or the watchdog's channel as
  `{ "kind": "http", "url": "https://<server>/v1/deploys/incidents/alerts", "authHeader": { "name": "Authorization",
"valueFile": "<a file holding Bearer <token>>" } }`.

One incident per job (`job_id` is unique): every later alert and every change the sync sees is a trail entry.

## The one click

The click asks the runner for the job **again**, then the guard decides. It is refused (409 `conflict`, the reason
in `rollbackBlocked` and in the trail) when:

| `rollbackBlocked`     | Why                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `not_reversible`      | The deploy dropped or rewrote data: going back to old images cannot undo it. The refusal names the snapshot the runner took first, to restore by hand. |
| `already_rolled_back` | The runner rolled it back (its own gate, the watchdog, a person on the status page).                                                                   |
| `rolling_back`        | A rollback is running.                                                                                                                                 |
| `rollback_released`   | The deploy was confirmed, so `:rollback` was released for the next one.                                                                                |
| `nothing_changed`     | The deploy stopped before it changed anything.                                                                                                         |
| `no_previous_images`  | No earlier version was recorded.                                                                                                                       |
| `runner_unreachable`  | No runner is configured, or it did not answer (503 `unavailable`).                                                                                     |

Otherwise the server asks the runner to roll the job back (`POST /v1/jobs/:id/rollback`, the person as the actor),
which retags each repository's `:rollback` image as `:latest`, brings the project up and checks the gate again; the
runner's action log copies it into the audit too (docs/deploy-runner.md § The status page).

**Who.** A target that names a coding project (`projectId` in the runner's config): whoever can see the project
reads its incidents, whoever may work in it acts on them. A target with no project: a server admin.

**The trail** (`code_incident_trail`) is append-only: every open, alert, rollback, refusal and resolve, with who and
when. A refusal is written on its own connection, so it stays even though the request then fails.

## Settings

`DEPLOY_RUNNER_URL`, `DEPLOY_RUNNER_CLIENT_ID` (default `hub`), `DEPLOY_RUNNER_SECRET_FILE` and
`DEPLOY_ALERT_TOKEN_FILE` (0600 files). With no runner the module is inert: the panel says so, the alert route
answers 503.

## Proof

verify-incidents (written for server mode, archived on `archive/server-mode`; not rewritten for the engine yet): the real server and database against the
real deploy runner (executor, journal, HMAC API, alert outbox) over a pretend machine. An outside alert on a deployed
deploy opens an incident whose click rolls the site back; a failed gate opens one by itself, already rolled back, so
the click is refused; a deploy that dropped a column is refused, stays deployed and the refusal names its snapshot;
the guard mutant (every click allowed) is caught by that check; rights and the alert token hold.
`tests/unit/features/code/incidents-view.test.tsx`: the panel's four states and a confirmed click. <!-- feature: code -->
