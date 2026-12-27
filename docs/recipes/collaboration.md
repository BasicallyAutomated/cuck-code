# Collaboration: sharing, projects and delegation

How the template's shared-work features fit together, how to configure or remove each piece, and what a backend must
do to make them real. The app runs for one person on their own machine, so organisations, roles, invitations and the
admin console went with server mode (L.11; kept on the branch `archive/server-mode`). The pieces:

| Piece  | Where                                                                                                                | Switch / tab |
| ------ | -------------------------------------------------------------------------------------------------------------------- | ------------ |
| The UI | `packages/ui/src/Work/` (the collaboration kit: [08 Components](../design-bible/08-components.md#collaboration-kit)) | —            |

Every visual is a library component configured by data (column specs, `ActionSpec` lists, `DescriptionItem`s,
`FilterSpec`s, sections); the feature folders hold queries, mutations, routing and the switches only.

## Naming

- **Projects** (`projects`) are team projects: tasks on a board. The coding workspace's projects are **code
  projects** (their own contract and tab). Never reuse one word for the other in copy, code or URLs.

## Shared conversations

Share (the conversation header's IconButton) opens the library's `ShareDialog`: access (view, or view and continue),
visibility (`org`, which in the app is its one person, or `anyone` with the link; `conversations.sharePublic`), Create / Update link, Stop
sharing. The link is `/shared/<token>` (the `shared` tab, no nav entry), a snapshot of the messages up to
`snapshotAt`; Continue copies it into the user's chats. Without the `shared` tab, Share copies the token alone.

## Backend checklist

What a real backend must provide (the template ships contracts, mocks and UI only):

- [ ] **Project membership rules**: `ProjectDetails.access` is computed per requester (`manageMembers` and
      `transferOwnership` for the lead or `projects.manage`; `leave` for a member who is not the lead) and every
      member endpoint enforces the same rule. A project always has exactly one lead: the lead cannot be removed,
      demoted or leave (`conflict`); `transferProjectOwnership` makes the target (already a member, else
      `validation`) the lead and the old lead a `member` in one transaction.
- [ ] **Audit log**: append-only, written by the server for every admin action and share; filtered queries; exports
      for large logs as a short-lived download URL instead of inline content.
- [ ] **Share links**: unguessable tokens; snapshots stored at share/update time; revoke is immediate; continue
      copies server-side.
- [ ] **Tasks**: ranks (fractional or lexorank) from the neighbours; activity events written by the server.
- [ ] **Agents**: the agent runtime picks delegated tasks up, reports progress, posts results, requests review,
      and honours cancel; failures end the run as `failed`.
- [ ] **Realtime**: publish `resource.changed` to the members who can see the resource; track `viewing` per
      connection and answer `viewers`; drop a viewer when its socket closes.
- [ ] **Notifications**: create `assignment` / `review` notifications with a `subject` where they lead to
      a feature's item; push `notification.created`.

## Remove a piece

- **A tab**: `pnpm feature:remove <id>`: its folder, copy, contract, mocks, tests, its
  capability group and the passages tagged for it.
- **`sharing.conversations`**: delete src/features/chat/sharing/, its line in ConversationView.tsx, the `shared` tab,
  src/api/contract/sharing.ts (+ http, mock, mock data, aggregator lines, docs rows), src/copy/en/sharing.ts, the
  sharing tests, then the switch.

- **A library component** you do not use: `pnpm component:remove <Name>`.

Then `pnpm contract:openapi` after any contract change.

## Tests to add

- Each switch on and off, pinned with `withSwitches`: `tests/unit/features/chat/sharing-off.test.tsx`.
- Library components: each `packages/ui/src/Work/<Name>/<Name>.test.tsx` (the KanbanBoard's keyboard model and
  announcements in particular).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
