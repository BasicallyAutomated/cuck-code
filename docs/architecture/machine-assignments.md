# Machine assignments (accounts phase 5)

Decisions (2026-12-01): every machine (an SSH machine, a paired Cuck Code worker, an AutoHUB agent) is
**assigned** to the people who may see and use it, by one of this app's admins; no assignment, no view, no use. The
admins hold every machine without one. Anyone else gets, by default, only Sandbox on the machine the app runs on.

| Piece       | Where                                                               | What it does                                                                  |
| ----------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| The rows    | `server/features/machines/migrations/0016_machine_assignments.sql`  | `machine_assignments (machine_id, user_id, origin, assigned_by, assigned_at)` |
| Their reads | `server/features/machines/assignments.ts`                           | a person's machines, a machine's holders, assign, unassign, the one seam      |
| The level   | `server/features/machines/service.ts` › `levelOf`, `listWithLevels` | the person-aware level every caller reads                                     |

## The level rule

`levelOf(machineId, person)` and `listWithLevels(person)` take the PERSON (`Actor`: their id and whether they are one of
this app's admins), never a bare id. A request builds it from its principal (`actorFor`, `isServerAdmin`); a caller that
holds only an id (a job, a lease's re-check, a session's runs-on view) reads it from the rows (`MachinesService.personOf`).
The first person is always an admin, whatever a hand-built actor says.

1. An admin: the machine's own level, exactly as before (its ceiling, off, revoked, kiosk, the hub's limit).
2. Anyone else, on the machine the app runs on (`is_hub_host`): that level, but Sandbox at most (`hub_host`), assigned
   or not. Direct and Full there would run as the app's own user beside its secrets.
3. Anyone else, on a machine assigned to them (`machine_assignments`, either origin): the machine's own level.
   Its reason says why they hold it: `assigned` (an admin assigned it), `stockyard` (Stockyard did); `owner` ("You
   paired it.") only for the person who paired it. A cap of the machine's (off, kiosk, the hub's limit) keeps its own
   reason; on the app's own machine nobody assigned them it is `hub_host`
   (`server/features/machines/assignments-reason.test.ts`).
4. Anyone else, on any other machine: `none`, reason `unassigned`. Such a machine is never named to them: the list
   counts it in `hidden`, every route on it answers `not_found`, the `machines` tools leave it out and refuse it
   (`withheld`), a session cannot be placed on it, a lease on it is refused `level`.

An assignment holds from the next call (it is read at every check). Taking one away ends at once every lease of that
person above what they now hold. The panel's `canManage` is an admin's on every machine, and an owner's only on one that
is theirs to see.

Every caller passes the person: the panel and its routes (`actorOf`), `run_on_machine`, `copy_files` and the other
`machines` tools (built per session with the session's person), commands and terminals, imports from a worker, runs
and test matrices on workers, a page's game server, SSH targets reached through a worker, machine notes, the progress
board, a session's SSH machine (its choices, its choice, its turns), and the swarm's `run_on_swarm_machine` (the
session's owner, no longer the install's).

The local machine's commands: a session's `free` command mode (no sandbox) is an admin's only. `PATCH
/v1/code/sessions/:id { commands: 'free' }` answers 403 to anyone else, before anything else in that change lands, and a
turn of theirs runs a `free` session's commands in the default sandbox anyway (`commandModeFor`). The host's own
terminal stays the install owner's (`host-terminal.ts`).

The Code tab's terminal of a person who is not an admin runs inside the sandbox their commands run in (bubblewrap,
the network as in `sandbox-net`, only the project folder and a private /tmp writable, the app's own data hidden, a
shell's base environment with no secret: `server/features/code/person-terminal.ts`, `prefixedPtyAdapter`); an admin's
is today's shell on this machine. With no sandbox here (`LOCAL_SANDBOX=off`, or no bubblewrap namespace) nothing of a
non-admin's runs on this machine at all: their terminal and the Code tab's test run answer 403, every command of
their sessions is refused by the tool (`permission_denied`, reason `no_sandbox`, `NO_SANDBOX_COMMANDS`), their
project hooks do not run, their monitor checks answer why, and their stdio MCP servers are refused; in the sandbox
those see the app's data hidden too. Admins are unchanged. Proofs: `server/features/code/terminal-sandbox-people.test.ts`,
`server/features/sessions/no-sandbox-people.test.ts` (with `localSandboxSeams.tool` finding no bubblewrap).

## The API

This app's admins only: anyone else gets 403 on every route, whatever the machine (an unknown one too, so nothing
leaks); to an admin an unknown machine or person is `not_found` (`src/api/contract/machines.ts`).

| Endpoint             | Route                                            | What it does                                                         |
| -------------------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| `listMachineHolders` | `GET /v1/machines/:machineId/holders`            | the people the machine is assigned to (`MachineHolders`)             |
| `assignMachine`      | `POST /v1/machines/:machineId/holders`           | `{ userId }`: assigned by hand (`manual`), Stockyard never undoes it |
| `unassignMachine`    | `DELETE /v1/machines/:machineId/holders/:userId` | taken away (either origin); their leases above what is left end      |
| `listPersonMachines` | `GET /v1/machines/people/:userId`                | the machines assigned to a person (`PersonMachines`, for People)     |

Every assignment and unassignment is a `machine_events` row (`machine.assigned`, `machine.unassigned`).

Adding a machine is an admin's too (a pairing code, an SSH machine, its key, scan and test: 403 `ADD_MACHINES_ADMINS_ONLY` to
anyone else, since what they added would be no one's to see), and so are the Accept workers switch (off stops every
worker) and the fleet board (it names and steers every machine: `FLEET_ADMINS_ONLY`). Reading the gateway stays
anyone's.

## Stockyard auto-assign (5b)

An AutoHUB admin may turn on, per deployment, that each of the hub's agents is assigned here to the person its
Stockyard item is assigned to (`server/features/app-link/stockyard.ts`). The switch is the HUB's: every `hubMachines`
frame says it (`stockyardAutoAssign`, only `true` is on; absent from a 2.11 hub: off), and this app keeps the link's
latest word (`app_link_settings.stockyard_auto_assign`, app-link migration 0011). Each agent's item rides the same
frame (`inventory`, the cuck plugin 0.6.31+; read through `hubMachineInventory`, a malformed one reads as none and
never costs the agent). After the frame's agents are in (`HubAgents.settled`), in frame order per link:

- On: the agent's machine gets exactly one `stockyard` hold, for the person `inventory.assignee.personId` is on THAT
  link (`hub_people`; a disabled person is nobody). A new assignee takes it over; no assignee, no item, a malformed
  one or a person not linked here removes it.
- Off, an agent no longer offered, or the link unpaired (`forgetLinkHere`): every `stockyard` hold that link made goes
  (`assigned_by` `stockyard:<link>`).
- A `manual` hold is never added, changed or removed by it (a person already holding the machine by hand keeps that),
  and one hub's frame never touches another hub's machines. Whoever loses a hold has their leases above what is left
  ended at once.

## The client (5d)

- **The Machines tab** is this app's admins' and the people's with a machine assigned to them
  (`src/app/shell/account/admins-only.ts` › `adminsOrMachineHolders`). `AccountAccess.hasMachines` is `GET /v1/machines`
  (`holdsMachines`: any machine but the one the app runs on), asked only of a signed-in person who is not an admin, in
  the page's own cache entry; the shell's PageGate waits for it. Nothing is added to the session. Someone whose last
  machine is unassigned loses the tab; its address then says "You don't have any machines now" with a way back to Code
  (`hadMachines`: none now, one before on this device, `src/app/shell/account/machines-held.ts`; the fleet manifest's
  `nav.notShown`), not "not found".
- **A holder's page** (`src/features/fleet/FleetPage.tsx`): their machines only, a quiet line on who decides, never
  `/v1/fleet*`, and none of an admin's controls (Add a machine, Access, opt-in, kill switch, revoke).
- **A machine's People** (admins; `src/features/fleet/machines/MachineHolders.tsx`): its holders with "Assigned" or
  "Stockyard" and since when, Assign to… (people neither disabled, nor admins, nor holding it) and Unassign. A
  Stockyard holder can be unassigned, and the question says the hub's next offer gives it back while Stockyard still
  assigns it. Its own chunk, loaded only when an admin opens a machine's details (its picker weighs 25 kB).
- **Settings › People** (`src/app/accounts/PeopleSection.tsx`): each person's machines (`listPersonMachines`, "Every
  machine" for an admin) and the AutoHUBs they come from.
- **The mock**: `?mock=getSession:member` acts as its member, who holds one machine (`MACHINE_HOLDERS`); the list, the
  board and the assignment routes answer as the engine does (`tests/e2e/shell/fleet.holders.spec.ts`).

Proofs: `server/features/machines/assignments-people.test.ts` (with the allowAll mutant of `assignmentSeams.holds`),
`server/features/machines/assignments-api.test.ts`, `server/features/machines/add-machines-admins.test.ts`,
`server/features/sessions/free-commands-admins.test.ts`, `server/features/swarm/swarm-tools-owner.test.ts`,
`server/features/app-link/stockyard-auto-assign.test.ts` (two stand-in hubs),
`packages/sdk/src/hub/app-link/leases-inventory.test.ts`; the client's: `tests/unit/shell/machines-tab-holders.test.tsx`,
`tests/unit/features/fleet/machine-holders.test.tsx`, `tests/unit/accounts/people-machines.test.tsx`,
`tests/unit/api/mock-member.test.ts`, `tests/unit/features/fleet/holders-lazy.test.tsx`,
`tests/unit/shell/machines-gone.test.tsx`.
