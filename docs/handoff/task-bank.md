# Hand-off task bank

These tasks test whether the docs are enough. A weaker agent gets one task's **Prompt**, word for word, plus this
repository, and nothing else. It should need only [AGENTS.md](../../AGENTS.md), one feature card in
[docs/map](../map/README.md) and one recipe. How to run a round and score it:
[Run a hand-off proof round](../recipes/run-a-handoff-proof-round.md). Results go to
[the scorecard](../handoff-scorecard.md) (`pnpm handoff:scorecard`).

Each task lists:

- **Prompt**: what the agent is told.
- **Should read**: the docs a good run opens. A run that needed more points to a docs gap.
- **Expected files**: what a correct change touches. "New:" files do not exist yet. Generated files and copy
  catalogs count. A run that touches much more has gone off course.
- **Done when**: how the grader decides. Every task also needs `pnpm verify` green on the result (run it in steps,
  as AGENTS.md says).

A task id never changes or gets reused, because results point to it. To retire a task, mark it _(retired)_ in its
heading. Every wave adds one task (AGENTS.md, "Definition of done").

### T01 · Add a tab

**Prompt:** Add a "Notes" tab: a list of the user's notes (title and last edited time) from a new
`GET /v1/notes` endpoint, with an empty state. Put it after Files in the nav.

**Should read:** `docs/recipes/add-a-tab.md`, and one card in `docs/map/features/` as an example.

**Expected files:**

- New: src/features/notes/, src/copy/en/notes.ts, src/api/contract/notes.ts, the mock and HTTP fragments, and
  tests/unit/features/notes/ and tests/e2e/shell/notes.spec.ts. All of these come from `pnpm new:feature`.
- New: docs/map/features/notes.md, with the hand-written block filled in.
- Edited: `config/features.ts`, `src/app/features/manifests.ts`, `src/app/route-paths.ts`,
  `src/api/contract/endpoints.ts`, `docs/api-contract.md` and `scripts/map/backend.ts`.

**Done when:** `/notes` lists the mock notes and shows the empty state with `?mock=empty`. The card has no
`TODO(card)` left, and `pnpm docs:gen` changes nothing.

<!-- feature: lab -->

### T05 · Add a Lab view _(retired)_

Retired when the Lab became the AI workbench: the Lab's views are workbench modules now. T19 replaces it.

**Prompt:** Add a "Costs" view to the Lab that shows the snapshot's token and dollar totals per model as a table.

**Should read:** the old Lab view recipe (gone; see T19).

**Done when:** retired.

<!-- /feature -->

### T10 · Add a component

**Prompt:** Add a Rating component to the UI library: one to five stars, read-only or editable, keyboard
accessible. Show it in the gallery.

**Should read:** `docs/recipes/add-a-component.md`, `docs/design-bible/08-components.md`.

**Expected files:** `pnpm new:component Rating` creates packages/ui/src/Rating/ and edits `packages/ui/src/index.ts`,
`packages/ui/src/types.ts`, the gallery and `docs/design-bible/08-components.md`. Then fill them in.

**Done when:** the gallery shows Rating in its states, arrow keys change an editable rating, a screen reader hears
"3 of 5 stars", and its unit test passes.

### T14 · Rebrand to a green palette

**Prompt:** Rebrand the app to a green accent (around #1f8a4c), keeping contrast AA in both themes.

**Should read:** `docs/recipes/rebrand.md`, `docs/rebranding.md`.

**Expected files:** `brand/brand.config.ts`, and everything `pnpm brand:sync` regenerates. No component files.

**Done when:** `pnpm brand:check` passes with no contrast findings, and the gallery shows the green accent in both
themes.

### T17 · Add a quick-note Popout preset

**Prompt:** Add a `quick-note` Popout preset: form-like (a stray click outside keeps what was typed), `pin: 'float'`,
and `phone: 'sheet'`. Offer it in the overlay playground's preset Select with its copy, and cover it with a unit test,
a case in the overlays e2e spec and a docs row.

**Should read:** `docs/recipes/add-an-overlay-preset.md` (Steps: a Popout preset), the `popout-presets` entry in
`docs/map/registries.md`.

**Expected files:** `packages/ui/src/Popout/presets.ts` (above the `// @gen:popout-presets` anchor), `packages/ui/src/types.ts` (the
`PopoutPresetName` union), `src/features/dev-gallery/sections/overlay-playground.tsx` (the preset Select),
`src/copy/en/gallery.ts` (`gallery.overlayPlayground.popout.presets`), `packages/ui/src/Popout/Popout.test.tsx`,
`tests/e2e/shell/overlays.spec.ts`, and the preset list in `docs/design-bible/08-components.md`. Nothing else.

**Done when:** `<Popout preset="quick-note">` keeps its text on an outside press and closes on Escape, it can be pinned
as a floating panel, it opens as a bottom Sheet on phones, the playground offers it, axe passes on it in the e2e
spec, and `pnpm verify` is green.

<!-- feature: approvals -->

### T18 · Add an approval preview kind

**Prompt:** Agents in our app book freight. Add a `shipment` approval preview kind (carrier, tracking number,
destination, weight in kg) so a request with `preview: { kind: 'shipment', data }` shows those four facts in the chat
and in the approvals center instead of the key-value fallback. Add a sample request that uses it to the mock, a
gallery specimen and a unit test.

**Should read:** `docs/recipes/build-your-own-approval.md` (Example 1), `docs/map/features/approvals.md`.

**Expected files:** `packages/ui/src/Approval/previews/previews.tsx` (the component), `packages/ui/src/Approval/previews/data.ts` (the
guard), `packages/ui/src/index.ts`, `src/copy/en/ui.ts` (`ui.approval.preview.shipment`), `src/app/approvals/registry.ts`
(`previews.shipment`), `src/mocks/approvals.mock.ts`, `src/features/dev-gallery/sections/approvals.tsx`,
`docs/design-bible/08-components.md`, and a test beside the component. Nothing in `src/features/chat` or
`src/features/approvals`.

**Done when:** the sample request shows the four facts in the approvals center (a reply carrying it draws the same
card); data missing a field falls back to key-value; the specimen passes axe in the gallery; and `pnpm verify` is green.

<!-- /feature -->

<!-- feature: agents -->

### T19 · Add or move a workbench module

**Prompt:** Add a "Guardrails" workbench module to the agents feature: a list of the assistant's content rules (a
name and whether it is on) from a new `GET /v1/agents/guardrails` endpoint, with an empty state, in the Lab's
Govern group. Then move the Memory module into the settings dialog.

**Should read:** `docs/recipes/add-a-workbench-module.md` (Steps, then Move a module), `docs/map/features/agents.md`.

**Expected files:** New: src/features/agents/views/GuardrailsView.tsx and a unit test under
tests/unit/features/agents/. Edited: `config/workbench.ts` (a `guardrails` line with its JSDoc and `@feature
agents`, and `memory: 'settings'`), `src/features/agents/modules.ts` (`AGENT_MODULES`), `config/capabilities.ts` if
it gets a switch, `src/copy/en/agents.manifest.ts` and `src/copy/en/agents.ts`, the agents contract, its mock and
HTTP fragments, `docs/openapi.json`, and the bible's generated table of modules (`pnpm docs:gen`).

**Done when:** `/lab/guardrails` lists the mock rules under Govern (empty with `?mock=empty`); the move was made with
`pnpm workbench:place memory settings`, and `/lab/memory` now opens the settings dialog on the Memory section; and
`pnpm verify` is green.

<!-- /feature -->

<!-- feature: fleet -->

### T20 · Add a probe check to SSH machines

**Prompt:** When an SSH machine is tested, also check that the account can write in the projects folder (a temporary
file made and removed there). A folder the account cannot write in fails the test with its own problem,
`no_write`, worded on the card and in the add dialog in every language.

**Should read:** `docs/recipes/add-an-ssh-machine.md` (Steps: changing how it works, step 3),
`docs/architecture/ssh-machines.md`.

**Expected files:** Edited: `server/features/machines/ssh/scan.ts` (`probeOn`, `ProbeProblem`),
`server/features/machines/ssh/service.ts` (`PROBE_MESSAGE`, the stored problems), the contract's
`SshMachineProblem` (`src/api/contract/machines.ts`) and its zod enum (`src/api/worker/http/machines.ts`),
`src/copy/{en,es,pt}/machines.ts` (`machines.ssh.problem.no_write`), `docs/openapi.json`; a
case in `server/features/machines/ssh/ssh-host.real.test.ts` with a read-only folder.

**Done when:** a read-only folder fails the test with `no_write` and its words, a writable one still passes (the
control), and `pnpm verify` is green.

<!-- /feature -->
