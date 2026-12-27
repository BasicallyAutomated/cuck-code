# Build your own approval

Every action that waits for a person (an agent's tool call, a mail send, a payment, a coding command, a research
plan) is one `ApprovalRequest` (`src/api/contract/approval-requests.ts`) drawn by one card: `ActionApprovalCard`
in `packages/ui/src/Approval`. The card is made of parts (`ApprovalCard.Frame`, `.Header`, `.Preview`, `.Fields`,
`.Comment`, `.Actions`, `.Status`, `.Result`, `.Timer`) over one headless hook, `useApproval`, and it reads
everything that varies from a registry: preview kinds, button kinds, field widgets, risk levels, statuses and
presets. The defaults are `APPROVAL_REGISTRY`; the app's own is `APP_APPROVAL_REGISTRY` in
`src/app/approvals/registry.ts`, which every card in the chat and the approvals center reads. Nothing is global:
`extendApprovalRegistry` returns a new registry and `ApprovalProvider` hands it to the cards below it.

Pick the smallest step that does the job, from a request the server shapes (no client code) to a layout of your own.

## Steps

1. **File the request.** Whatever asks calls `createApproval` (`CreateApprovalRequest`): the `tool`, its `args`, a
   `preview` (`{ kind, data }`), the `risk`, and optionally `actions`, `fields`, `mode` (`dry_run`), an `assignee`
   and an expiry. With a `conversationId` the reply shows it as an `approval_request` part too. The server answers
   an `executionToken` once: keep it to claim the execution after approval (`claimApprovalExecution`).
2. **Choose how it looks** with one of the five examples below. Most requests need none: `pickApprovalPreset`
   chooses a preset from the request (a payment preview → `payment`, critical risk or a delete → `destructive`,
   editable `fields` → `review-edit`, more than two actions → `choice`, else `confirm`).
3. **Words.** Library words live under `ui.approval` in `src/copy/en/ui.ts`; a feature's own words in its catalog.
   What the request carries (title, reason, a custom action's `label`) is data, shown as written.
4. **Gallery.** Add a specimen to `src/features/dev-gallery/sections/approvals.tsx` for a new kind or preset, so
   the screenshot baseline covers it.

### Example 1: a preview kind of your own

A request whose `preview.kind` the registry does not know is drawn as key-value pairs. To draw it your way, write a
component that takes `ApprovalPreviewProps` and a guard for its data, wrap them with `defineApprovalPreviewKind`,
and add the kind to `APP_APPROVAL_REGISTRY` (`previews`). Data the guard refuses falls back to key-value, so a
malformed request still shows what it holds. The gallery's `vault_secret` kind is a worked example.

```tsx
previews: {
  vault_secret: defineApprovalPreviewKind<VaultSecret>({ accepts: isVaultSecret, icon: 'warning', component: VaultPreview }),
},
```

Where each piece goes (the golden rules: visuals in the library, glue in the app):

- the component and its guard: the library, beside the shipped kinds (`packages/ui/src/Approval/previews/previews.tsx` and
  `packages/ui/src/Approval/previews/data.ts`), built from library parts (`DescriptionList`, `CodeBlock`, `MoneyText`…),
  exported from `packages/ui/src/index.ts` with its row in `docs/design-bible/08-components.md`;
- its words: under `ui.approval.preview` in `src/copy/en/ui.ts` (what the request carries is data);
- the registration: `previews` in `APP_APPROVAL_REGISTRY` (`src/app/approvals/registry.ts`), so the chat and the
  center both draw it;
- a sample request using it in `src/mocks/approvals.mock.ts`, and a specimen in the gallery's approvals section.

### Example 2: a button of your own

The server defines a request's buttons (`ApprovalActionDef`: `id`, `effect`, `label`, `scopes`,
`requireComment`, `confirm`). Without any, a request has `DEFAULT_APPROVAL_ACTIONS` (Approve, Reject). A custom
action such as `{ id: 'send_to_legal', effect: 'reject', label: 'Ask legal first', requireComment: true }` shows
with the server's words and no client code. To give a known id its own variant, icon or words everywhere, add an
`ApprovalActionKind` under `actions` in `APP_APPROVAL_REGISTRY`; an unknown id falls back to its effect
(`effect:approve`, `effect:reject`).

### Example 3: a preset of your own

A preset is plain data (`ApprovalPreset`): the layout (`buttons`, `choice`, `steps`), the edit form (`never`,
`toggle`, `open`), the comment box, whether a reject needs a reason, the confirmation (`typed`, `hold`), the edge,
the scopes, the timer. Change a few fields of a shipped one with `defineApprovalPreset`, then pass it as `preset`,
or register it under `presets` and choose it from your glue:

```ts
const contract = defineApprovalPreset('destructive', { kind: () => t('legal.approval.kind'), confirm: 'hold' });
```

### Example 4: fully headless

When the card's layout does not fit (a queue's detail pane driven by keys, a panel of your own), call
`useApproval({ request, onDecision })` and compose the parts you want around its `ApprovalController`: `buttons`,
`choose(key)`, `setArg`, `setComment`, `confirming`, `phase`, `error` and `retry`.
The approvals center does this in `src/features/approvals/ApprovalDetail.tsx` so its A, R, E and C keys drive the open request. <!-- feature: approvals -->
`approvalButtons` resolves the buttons without the hook, for a renderer of your own.

### Example 5: server-defined actions and fields, no client code

Send `fields` (a JSON-schema subset, `ApprovalFieldsSchema`) to let the person edit arguments before approving:
strings, multiline text, numbers, booleans, choices (`enum`) and tag lists draw from the field registry, and
`widget` picks a widget your app registered under `fields`. The server validates the edits against the same schema
and binds the approved arguments by hash (`approvedArgsHash`), so execution runs exactly what was approved. Add
`actions` with `confirm: 'typed'` and `confirmPhrase` for a destructive step, or `scopes` (`tool`, `session`,
`conversation`) to offer "always" grants.

## Deciding

The card's `onDecision` gets an `ApprovalDecisionDraft`; `toRespondToApproval` turns it into the body of
`respondToApproval`. In the app, use `useDecideApproval` (`src/app/approvals/use-decide.ts`): it sends the
decision behind the "Confirm it's you" gate (high and critical risk need a recent sign-in), stores the answer and
refreshes the lists, the counts and the chat's card.

## Tests to add

- A unit test of your preview kind beside it (its guard accepts and refuses), like
  `packages/ui/src/Approval/ActionApprovalCard/ActionApprovalCard.test.tsx`.
- For glue that decides: a test like `tests/unit/features/approvals/center.test.tsx` (decide through the page). <!-- feature: approvals -->

**Done when:** the request shows your way in the chat and in the approvals center, and `pnpm verify` is green.
