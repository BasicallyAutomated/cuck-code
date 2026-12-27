# Agents co-editing one file (A4g.9)

Two or three agents of one feature edit ONE file together through its **shared live copy**, instead of splitting the
feature into lanes that collide at merge. The copy is the editor's document-model seam
([coding architecture › Seams for multiplayer](../coding-architecture.md)) on the server: one text per file, every edit
anchored to characters, never line numbers. People edit the same copy beside the agents ([People](#people-a4g10), A4g.10).

## The pieces (`server/features/co-editing/`)

| File                | What it holds                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `text.ts`           | `SharedText`: the text, a revision counter and the ops that made each revision; `mapPosition` and `rebaseOp`          |
| `claims.ts`         | `RegionClaims`: region claims anchored through an `AnchorStrategy` (characters), with a lifetime that lapses          |
| `shared-file.ts`    | `SharedFile`: one copy — agents and their inboxes, claims, edits, the check queue, the only disk write and commit     |
| `check-queue.ts`    | One check run at a time per copy; a run `covers` every revision queued while the previous one ran                     |
| `checks.ts`         | `snapshotChecks`: the typecheck and the affected tests on a snapshot with every shared copy written over it           |
| `guard.ts`          | `guardToolHost` and `sharedPathRefusal`: a direct write or commit of a shared file is refused                         |
| `sharing-policy.ts` | The supervisor's rule: 2–3 agents of ONE feature per file, never a 4th, never another feature                         |
| `service.ts`        | `CoEditService`: copies by project and path, admission, `share` (the supervisor's port), `isShared` (the guard's)     |
| `tool-port.ts`      | The agent's `co-edit` folder over the service: each answer drains the agent's inbox into `events`                     |
| `workspace.ts`      | Per app: the service, and per project its disk, git (the lanes' git service) and checks (the project's own execution) |
| `module.ts`         | `GET …/shared-files` and `…/shared-files/file?path=` for the Code tab's Shared files panel (read only)                |

## Edits anchored to characters

An edit names the revision it was written against (`{ revision, from, to, insert }`) and is **rebased** through every op
applied since (`SharedText.rebase`): each end is mapped like a cursor (`mapPosition`; a range's start sticks after text
inserted exactly at it, its end before). So two agents who read revision 4 and edit different places both land where they
meant, in either order. History keeps 500 ops; an edit against an older revision is refused (`stale_revision`), never
guessed. An edit can also name old text inside one of the agent's claims (`{ claimId, oldText, newText }`).

## Region claims that expire

An agent claims the characters it will change (an excerpt that occurs once, or a range of a revision it read) and may
edit only **inside its own live claims** and **outside everyone else's** (`held`, naming until when). A claim's ends move
with every edit: another agent's insert above it shifts its offsets by the inserted length, and its text stays the same;
another agent's insert exactly at an edge lands outside; the owner's own insert at its end grows it. A claim lasts its
`ttl` (default 2 minutes, at most 15) after it was taken **or last used**; then it lapses, every agent on the file is told
(`expired`), and another agent may take the region. A stalled agent never holds a region for good.

## Checks after every change, for everyone

Each applied edit queues a check. A run writes every shared copy of the project over a snapshot of the project (a copy of
its files under the project data folder's `co-edit/`, `node_modules` linked, refreshed from files whose size or time
changed) and runs the typecheck (`node_modules/.bin/tsc --noEmit`; `none` without one) and the tests that reach the file
through the import graph (`server/features/test-runs/selection.ts`; a change it cannot place runs everything) with the
project's test command. The live tree is never touched. The result (`revision`, `covers`, both outcomes) goes into the
inbox of **every** agent on the file, not just the one that edited, and the next tool call of each carries it. On a server
the commands run through the project's sandbox (`hostRunner` over its execution); in local mode on this machine.

## Disk writes and commits only through the shared copy

While a file is shared:

- `SharedFile.write` is its only disk write (against the etag it read; a file changed under it is `disk_conflict`);
- `SharedFile.commit` writes, then commits exactly that file through the lanes' git service (never `main`, the
  project's hooks and the secret scan as usual), with a `Co-Edited-By` trailer naming the agents on it;
- every other path is refused: `guardToolHost` answers `protected_path` (`details.reason: 'shared_copy'`) to `fs.write`,
  `fs.edit`, `fs.move`, `fs.delete` of the file and to a `git.commit` that would stage it (no `paths` stages everything).

The last agent to leave closes the copy once its edits are written; unwritten edits keep it open.

## The supervisor decides who shares

`planSharing(parts)` turns a split plan into share groups: every file two or more parts of one feature touch, the first
three parts sharing it, the rest refused (`too_many`). `CoEditService.share(projectId, parts)` records the groups; an agent
opening a shared file is admitted by `admit` (same feature, fewer than three). The supervisor's hook is one call,
`shareSplitWork(services, projectId, parts)` (`server/features/supervisor/co-edit-share.ts`), when it splits a feature's
work. Its splitting step runs in live sessions (`SessionCoEdit.split`): as each subagent of a reply starts, every one
that changes code (a coder or a designer) is a part of the session's feature, with the project paths its task names
(`packages/agent-runtime/src/supervisor/split.ts`), and the parts so far go to `shareSplitWork`; each file 2–3 of them
touch is opened at once as one shared copy with those parts on it, so from then on a direct write of it is refused and
their edits land in the one copy (a part that started before its file was split may have written it already: the copy
opens from the disk). Proof: verify-session-checks' split check (mutant `noSplit` caught).

Live sessions (`server/features/sessions/co-edit-wiring.ts`) get the `co-edit` folder and the write guard on every
turn's tool host. A session's feature is its lane's, else the project's own tree (two sessions editing the project's
tree share one copy); a reply's subagents share their reply's. The Code tab's `writeCodeFile` refuses a shared path
(`forbidden`). Proof: `server/features/sessions/verify-session-checks.test.ts` (mutant `guardDropped` caught).

## The agent's tools (`packages/agent-runtime/src/tools/co-edit/`)

`open_shared_file` (join: text, revision, agents, claims, last check), `claim_region`, `edit_shared` (inside your claim;
the checks re-run for everyone) and `release_shared` (give claims back; `then: write | commit | leave`). Every answer carries
`events` since the agent's last call. Attached as the `CO_EDIT` host extension (`coEditToolPort`).

## People (A4g.10)

A person joins the copy the agents edit, from the Code tab's Shared files panel (**Edit together**): the editor
(`packages/ui` `CodeEditor`, `collab` prop) is then driven by the copy. One call does everything a person's browser needs:
`syncCodeSharedFile` joins or stays (like presence's beat), says where the cursor is and reads what changed since the
revision the browser holds (the whole text on the first call). `editCodeSharedFile` sends edits written against a
revision; `leaveCodeSharedFile` leaves at once; `writeCodeSharedFile` is the copy's one disk write, by a person.

| File (`server/features/co-editing/`) | What it holds                                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `people.ts`                          | `People`: who is on the copy, a cursor as two character anchors, a colour slot, the 30 s presence window  |
| `shared-core.ts`                     | `SharedCore`: the state and `apply`, the ONE place the text changes: an agent's edit and a person's alike |
| `people-api.ts`, `people-views.ts`   | `sync`, `edit`, `leave`, `write` over the service (no HTTP) and the answer a browser reads                |
| `people-routes.ts`                   | The four routes: the project opened for `work`, the copy's refusals as `conflict` (the reason first)      |
| `people-fanout.ts`, `people-live.ts` | Who hears a change (the people on THAT file, the author left out), coalesced into one realtime hint       |
| `people-mutants.ts`                  | The proof's mutants: edits placed by line and column, and a change told to nobody                         |

- **Same anchors, same claims.** A person's edit is rebased by characters through every op since its revision (`SharedText`);
  it needs no claim of its own, and is refused as a whole (`conflict`, `held`) when any part lies inside an agent's
  live claim. Claims move with a person's edits exactly as with an agent's. People are not agents: they do not count toward
  the three agents per file, and a file only people have opened has no feature until the first agent joins.
- **Cursors are characters.** Sent against the revision the browser holds, rebased on arrival, then moved by every edit
  (the author's own after its insert, anyone else's before it). Six colours: `--cc-color-chart-1…6`, by slot.
- **Hints, never data.** A change sends one `resource.changed code-coedit:<project>` to the people on that file except the
  one who caused it (bursts share one hint); each browser then calls `sync`. A person who stops calling in is dropped after
  30 s (the browser calls every 10 s); the last one out closes the copy once its edits are written.
- **The browser** (`packages/ui/src/Code/CodeEditor/collab*.ts`): `CollabEngine` keeps the mirror (the copy's text at a
  revision), the edits in flight and what was typed since; someone else's edit is transformed over both, ours placed
  after theirs at a shared position (as the server rebases it). Once the log shows our own ops the mirror has them as the
  server applied them, and an editor that differs from the mirror with nothing pending is replaced by it
  (`drifted`): overlapping replacements may land slightly differently for a moment, never for good. Typing inside a claim is
  cancelled in the editor (`claimFilter`) and a refusal from the server puts the editor back on the copy's text.
- **Not built.** Saving through the lane tree's git (a person's Save writes the copy; committing is the agents' `release_shared`),
  the Code tab's own file editor joining by itself (a person opens **Edit together**), phones (D10), per-person undo of
  others' work (remote edits are kept out of history).

## Proof

<!-- feature: code -->

- People (A4g.10, the person half archived with server mode, `archive/server-mode`): a two-browser run on the real server
  (Ann, Bo and a scripted agent Ada on one file) passes clean and FAILS against each mutant (`noFanout`, `lineAnchors`);
  `tests/node/co-editing/people.test.ts` (random interleavings converge; claims; cursors; presence window; two negative
  controls); `tests/browser/co-edit/collab.test.tsx` (two real editors on one fake hub).

<!-- /feature -->

## Proof (agents, A4g.9)

`node scripts/verify/co-editing.ts` (through the memory gate; real git, real `tsc`, real `node --test` in a temp folder;
the checks are `server/features/co-editing/verify-co-editing.ts`): `anchor`, `expiry`, `checksForAll`, `sharedOnly`,
`supervisor`, each with a mutant it catches — line-number anchoring, claims that never expire, results shown only to the
editing agent, a bypassing disk write, no cap on agents per file. Unit proofs: `tests/node/co-editing/`.

## Not wired yet (hooks outside this folder)

- People: nothing outside this folder, beyond the Shared files panel's **Edit together**; the Code tab's direct file
  write (`writeCodeFile`) should still ask `sharedPathRefusal` first (below).

- The session host attaches `CO_EDIT` (`coEditToolPort`) beside the lanes extension, adds `co-edit` to the code
  profile's folders and wraps each session's tool host in `guardToolHost`; the Code tab's file write route asks
  `sharedPathRefusal` first.
- The supervisor calls `share` when it splits a feature's work: a part's files are the paths its task names (a repo-map
  prediction, or its lane's claims, would name more).
- Shared copies live in the app's memory: a restart drops unwritten edits (the agents re-open from disk).
