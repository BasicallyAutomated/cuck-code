# Add a coding agent part type

A coding agent's reply carries parts besides its text: a plan, file edits, commands, permission requests, test runs,
checkpoints. They are `MessagePart` kinds defined in `src/api/contract/agent-parts.ts`, shared by the chat timeline,
the Code tab and the CLI. `AGENT_PART_TYPES` is the closed list of kinds. The UI library draws each kind with one card,
looked up in `AGENT_PART_RENDERERS` (`packages/ui/src/Code/AgentPartView/registry.ts`) by `AgentPartView`. The design rules
are in [coding architecture › Rendering parts](../coding-architecture.md#rendering-parts).

A new kind is a contract type, a schema, a card and one registry entry, plus the mock that emits it.

## Steps

1. **Contract.** In `src/api/contract/agent-parts.ts`, add an interface with `readonly type: '<kind>'`, an `id`, and
   everything its card shows (no lookups into feature state; statuses as closed unions). Add it to the `AgentPart`
   union and to `AGENT_PART_TYPES` (the `satisfies` clause rejects a kind the union lacks). `MessagePart` includes
   `AgentPart`, so the message contract needs no change.
2. **An action?** Every interaction a card offers is one `AgentPartAction`. A new interaction is a new member of
   that union, an endpoint the server answers, and its case in the client's dispatcher.
   `actOnCodePart` in `src/api/contract/code.ts` maps each action to its endpoint. <!-- feature: code -->
3. **Schema.** In `src/api/worker/http/agent-parts.ts`, add the kind to the `PART` map (and its statuses to the enums map above it),
   write `<kind>PartSchema`, and add it to `AGENT_PART_SCHEMAS`. That list is spread into `messagePartSchema`
   (`src/api/worker/http/chat.ts`), so the HTTP backend accepts the part with no other change.
4. **The card.** Generate it in the coding parts gallery section:

   ```sh
   pnpm new:component <Name>Card --category data --section coding-parts --dir Code
   ```

   In `packages/ui/src/types.ts`, its props extend `AgentPartCardProps` of the new part, and the kind gets its entry in
   `AgentPartCardPropsByType`. Build it on `PartCard` from library parts. Its kind label goes under
   `ui.code.parts.kind` in `src/copy/en/ui.ts`, its other words in a block of their own under `ui.code.parts`.
   Finish the row the generator added to [08 Components](../design-bible/08-components.md).

5. **The registry.** Add `<kind>: <Name>Card` to `AGENT_PART_RENDERERS`. The `AgentPartRenderers` mapped type makes
   a missing entry a compile error. If the card needs something from the provider (an opener, live output), add it
   to `AgentPartsContextValue` and pass it in `packages/ui/src/Code/AgentPartView/AgentPartView.tsx`.
6. **The chat timeline** needs nothing: the reply's flow (`src/app/message-parts/ReplyFlow.tsx`) keeps every agent part, in order, <!-- feature: chat -->
   while `code.enabled` is on, and the row draws each through `AgentPartView`. <!-- feature: chat -->
7. **The mock.** Make the mock coding agent emit it: `src/mocks/code/agent.ts` appends parts with `io.part(…)` and
   updates them in place with `io.update(index, …)`; what each scenario says and does is data in
   `src/mocks/code/script.ts`. A part the user acts on also needs its handling in
   `src/api/worker/mock/code-workspace.ts`.
8. **The CLI.** Add a case to `renderPart()` in `packages/cli/src/terminal/parts.ts` (unknown kinds render nothing
   there), with its words in `packages/cli/src/copy.ts`: one `▸` step row where it can (`step()`), a panel
   (`panel()` in `terminal/layout.ts`) only for something read line by line, like a diff. If the part changes in
   place after it arrives, add its case to `itemDone()` in `packages/cli/src/terminal/turn-view.ts`, so the session
   prints it to the scrollback only once it is final.
9. **Gallery.** Give the new card a specimen with fixed data in `src/features/dev-gallery/sections/coding-parts.tsx`
   (its caption under `gallery.codingParts` in `src/copy/en/gallery.ts`), and add a part of the kind to the
   AgentPartView specimen's reply.
10. **Docs.** Add the kind's row to the table in
    [coding architecture › Rendering parts](../coding-architecture.md#rendering-parts), then run
    `pnpm contract:openapi`.

## Tests to add

- The card's own test (`packages/ui/src/Code/<Name>Card/<Name>Card.test.tsx`, generated): what it shows per status, its
  accessible name, and its action through `onAction`.
- `packages/ui/src/Code/AgentPartView/AgentPartView.test.tsx`: add a part of the kind to its list of parts. "Has exactly one
  card per AGENT_PART_TYPES kind" and "draws a … part with its card" then cover it.
- `tests/unit/code/schemas.test.ts`: add the schema to "each schema infers exactly its interface". "Every agent part
  type has a schema in the message part union" fails until step 3 is done.

<!-- feature: chat -->

- `tests/unit/features/code/steer.test.tsx` (or the card's own test beside it, like `choice-pick-card.test.tsx`): add
  the part to the reply, so the row is checked to draw it.

<!-- /feature -->
<!-- feature: code -->

- `tests/unit/features/code/agent.test.ts`: the scenario that emits it, end to end through the Code tab's glue.

<!-- /feature -->

- `packages/cli/test/terminal.test.ts`: `renderPart()` draws the kind.
- Regenerate the `coding-parts` gallery section's baselines:

  ```sh
  pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium \
    --update-snapshots -g "screenshot: coding-parts section"
  ```

**Done when:** a coding reply with the new part shows its card in the Code tab and the chat, the CLI prints it, and
`pnpm verify` is green.
