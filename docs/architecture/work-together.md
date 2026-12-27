# Starters and forks (A5.8, A5.13)

Two small engine features (a third, presence and handoff, is archived), their contract endpoints and the Code tab's
Forks and Starters tabs over them. The rules are pure, take their stores as ports and are proven in
`tests/node/work-together/`; each feature is also an engine module (`server/features/{starters,forks}/module.ts`,
after the sessions module).

## Presence and handoff (archived)

Presence and handing a session to another person (A5.7) need more than one person, so they went with server mode (L.11,
the branch `archive/server-mode`). What forks use moved into core (L.3): the mode rules (`ceilingFromKeys`,
`lowerMode`, `server/core/modes.ts`) that hold a fork to the forker's ceiling. `server/core/presence.ts` answers whether a
person holds a realtime connection.

## Starters (`server/features/starters/`, contract `src/api/contract/starters.ts`)

A starter is a template of one kind (project, automation, Front Page) at one level (hub, organization, personal).
`visibleTo` is the one visibility rule: hub is everyone's, an organization's starter its members', a personal one its
owner's. A starter another person cannot see reads as missing, never as forbidden. In the app every
starter is its one person's.

- `hub.ts`: the hub's own starters, built in and never stored: a Vite and React web app, a WebSocket game server and a
  chat plugin (its `plugin.json` passes the plugin validator). Each has its test and an `AGENTS.md`.
- `store.ts`: the table, the built-in starters beside it, and `codeProjectsPort`: a new project made exactly as
  `createCodeProject` makes an empty one, then each file written inside its folder (the path checked twice).
- Publishing: personal for anyone, an organisation's for its `projects.manage` holders, the hub's for a server admin
  (through the system handle: no tenant may write a hub row).
- **Automation and Front Page starters are listed and refused (`not_a_project`)**: nothing consumes them yet, and the
  tab says so on each such row.

## Forks and replays (`server/features/forks/`, contract additions in `src/api/contract/runs.ts`)

- `recordings.ts`: the recorded tool results of a session, read from its saved turns through `SessionStorePort` (never the
  engine's journal), and a `RecordedToolResultPort` over it. Inputs are compared with their keys sorted: `jsonb` does not
  keep key order, and the contract's `matchRecorded` compares JSON text.
- `fork.ts`: a new session holding the conversation up to and including a step (a step the turn does not have is
  refused). The fork's last turn is saved as `stopped`; its mode is the source's held to the forker's ceiling; the
  source is untouched. Files are not copied (rewind and checkpoints do that).
- `replay.ts`: another model decides what to call and **every call is answered from the recording; nothing is
  executed**, writes included. A call the recording lacks is a `gap` outcome or stops the replay.
- `replay-model.ts`: the `ReplayModel` port over the session's ROUTED model call (`hostingOf(services).model`), billed
  under the replay session's ledger. The model is offered the recorded tools by name.
- `live.ts`: what a live turn would execute with (the session's project tool host). The replay is handed it and never
  calls it; the HTTP proof counts the hosts opened (0; the mutant that answers with it opens one per call).
- `service.ts`: a replay is saved as a NEW session whose one turn holds the model's steps and the recorded answers;
  `code_session_lineage` records what each fork or replay was made from. `getCodeSessionLineage` lists the source's
  tool steps, its parent and its children.

The rules each route calls are looked up per server (`setWorkTogetherCore`, `setStartersCore`, `setForksCore`), so the
HTTP proofs run the same routes over a MUTANT copy of one file (`tests/node/work-together/support.ts` `loadMutant`).

Proof:

- rules, with mutants: `pnpm exec vitest run --project node tests/node/work-together`;
- endpoints through the HTTP worker, with mutants: `pnpm exec vitest run --project server server/features/presence
server/features/starters server/features/forks`;
- views (four states, two layouts): `pnpm exec vitest run --project unit tests/unit/work-together`. <!-- feature: code -->
