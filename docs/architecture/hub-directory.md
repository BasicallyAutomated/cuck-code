# The AutoHUB directory (accounts phase 5c)

Ask (2026-12-01). The details were decided on 2026-12-06. The hub says who its
businesses and people are over [the app link](app-link.md) (2.12); this app keeps an organisation per business, an
account per person and their memberships, per paired hub ([Several AutoHUBs](app-link-many.md)). The engine half is
`server/features/app-link` (`hub-directory.ts`, `hub-directory-plan.ts`, `hub-businesses.ts`, `hub-people.ts`); the
client shows it (What the client reads, below).

## The frame (link 2.12, `hubDirectory`)

`packages/sdk/src/hub/app-link/hub-directory.ts`: a hub→app stream frame, sent after `hello` and again whenever its
content changes (the hub rechecks it every ~15 s, like the offer of agents):

```ts
{ type: 'directory', businesses: [{ id, name, people: [{ personId, name, email: string | null, manage: boolean }] }] }
```

- The businesses with the cuck plugin enabled and, in each, the people who hold `plugin.cuck.access`. `manage`: they
  hold `plugin.cuck.manage` (AutoHUB Admin-role accounts hold it automatically). `personId` is the id a page tunnel's
  `viewer.subject` names (2.11).
- Each frame is complete: a business, or a person in a business, missing from it is gone.
- `checkHubDirectoryFrame` takes it strictly or refuses it whole (a malformed frame changes nothing): ids in the
  agent-id shape (1..200), names ≤200 with no control character, an email null or one `local@domain` ≤254, ≤500
  businesses, ≤5000 people a business, no business twice, no person twice in one business. Extra keys are dropped.
- The app offers `hubDirectory`; a link applies a frame only when the handshake agreed it. A 2.11 hub never sends it.

## The tables (`0012_hub_directory.sql`, `0013`, `0014`)

| Table             | What a row says                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `hub_businesses`  | `(link_id, business_id)` is the organisation `org_id` (unique: never shared), with the business's `name` at the hub |
| `hub_memberships` | the membership `(org_id, user_id)` was given by the hub `link_id` for `business_id`; any other membership is manual |
| `hub_people`      | origin `synced` besides `created` and `linked`: an account the directory made before the person's first visit       |

`hub_business_history (hub_url, business_id) → org_id` remembers which organisation each business of the hub at an
address (`app_links.hub_url`, as pairing normalizes it) was made as. It outlives the link and the `hub_businesses` row.
`hub_people_history` (`0014`) does the same for the hub's people (below).

A hub membership row references its `org_members` row (on delete cascade): a membership removed by hand takes its hub
row with it. `hub_businesses.org_id` references `orgs`, so an organisation a hub names cannot be deleted meanwhile.

## Applying a frame

`syncHubDirectory(services, linkId, frame)` (from the runner's `directory` case) checks the frame and applies it after
the link's earlier frames, in one transaction, reading and writing that link's rows only:

1. Businesses. A new one is a new organisation (`organizations/service.ts › insertOrganization`: not personal, no
   owner) named after it, cut to 80 characters. A renamed business renames it. A business gone from the frame loses
   its `hub_businesses` row and the memberships the hub gave in it; its organisation stays, an ordinary one. When the
   same hub's business comes back (to the directory, or with the hub paired again under a new link id), it gets that
   same organisation back (its projects live there), renamed to its name now. Another hub address with the same
   business id is another deployment: a new organisation.
2. Accounts. Each person listed with no hub person row on the link gets a password-less account
   (`directory/service.ts › insertPerson`: a personal organisation, never an admin) and a `synced` row, audited
   `account.hubCreated` with `synced: true`. Never when the hub gives no email, or the address already belongs to a
   person here: no account is merged by email; they link at [the welcome](app-link-28.md) (2.11).
3. Memberships, for every person mapped on the link (synced, or created or linked at the welcome), by
   `hub-directory-plan.ts › planMemberships` (the archive's rule, with roles): join the organisation of each business
   listing them, as `admin` when the hub marks them `manage` and `member` otherwise; change a hub-given role to the
   hub's; end a hub-given membership whose business no longer lists them. A membership made here is never touched: a
   person already in that organisation by hand gets no hub row, no role change and no removal. An owner made by hand
   is never demoted or removed by it.
4. Member counts are made again and the people touched have their access checked again.

The last good frame of each pairing is kept in memory with its install id. A person created or linked at the welcome
gets their businesses in that same transaction (`applyHubDirectoryTo`); a later pairing that takes the same link id
never sees the old frame.

## Unpairing a hub

`repo.ts › wipeLink` runs `releaseHubDirectory` in its transaction: every membership the hub gave ends (never an
owner's) and its `hub_businesses` rows go, then its hub people. The organisations, their projects and every account
stay: they are ordinary organisations of this app from then on, and their admins add people by hand; pairing the same
hub address again re-attaches them to their businesses. Synced people keep their data. The same hub address paired
again also knows its people again: `hub_people_history (hub_url, subject) → user_id` (written with every hub person
row) maps each one back (`hub-people.ts › restoreHubPerson`) when the page door meets them or the directory lists
them, so a synced person lands in their own account with no welcome and a linked one needs not link again. Never
across hub addresses; a disabled person stays refused; a person who removed that link on purpose (`unlinkHubPerson`)
is not mapped back until they link again. `forgetLinkHere` forgets the link's last frame. AutoHUB platform admins
are not this app's admins.

## Renaming and deleting

While its `hub_businesses` row exists, a business's organisation is the hub's to name and to end:
`hub-businesses.ts › refuseHubBusinessChange` answers 403 with the hub's name for a rename or a delete. This app has
no route that renames or deletes an organisation yet; the one that adds them calls it first. The database refuses the
delete meanwhile. Members are still added by hand.

## What the client reads

- `MyOrganization.hub`: `{ linkId, hubName }` for a business's organisation, `null` for one of this app's own.
- `DirectoryPerson.hubs`: the AutoHUBs a person comes from, in this app's admins' list only.
- `MachineHubView.linkId`, `hubName`, `businessName`: the hub offering an agent, and its business's name from that
  hub's directory (`null` when unknown; never another hub's business of the same id).
- `OrganizationMember.fromHub` (5d): the membership is the hub's (`hub_memberships`, read by
  `organizations/service.ts` › `membersOf`).

What it does with them (5d): the account switcher puts each deployment's businesses under a heading of its own, between
Personal and "This {appName}" (`AccountControl.tsx`, the kit's menu `heading`); the Machines list groups agents by
deployment, then business, and an admin acting in a business's organisation sees that deployment's only
(`src/features/fleet/list/groups.ts`); Settings › People shows a person's AutoHUBs as chips; Settings › Organization
says a business's organisation is "From <hub>", marks the members the hub gave and offers them neither Remove nor
another role (the next directory would undo either).

## Tests

- `packages/sdk/src/hub/app-link/hub-directory.test.ts`: the version and capability, the bounds, and property tests
  of the check (well-formed frames taken, one malformed part refuses the frame, anything taken is well formed).
- `server/features/app-link/hub-directory-plan.test.ts`: the plan, with a property test.
- `server/features/app-link/hub-businesses.test.ts`: unpairing on seeded rows, the 403, the table rules.
- `server/features/app-link/hub-directory.test.ts`: the real engine with two links and the real page door: the
  frames, the welcome, manual memberships, the address in use, hub B never touching hub A, malformed frames,
  unpairing, the contract's fields.
- `server/features/app-link/verify-hub-directory.test.ts`: two stand-in hubs over their streams with the same ids.
- `server/features/app-link/hub-directory-reattach.test.ts` and `verify-hub-directory-repair.test.ts`: a business back
  in the directory, and its hub paired again (a new link id, the real routes), keep the same organisation and its
  project; another address with the same business id gets a new one; manual memberships untouched.
- `server/features/app-link/hub-people-repair.test.ts`: the same address paired again maps its synced and linked
  people back (page and directory); another address, a disabled person and one who unlinked themselves are not.
