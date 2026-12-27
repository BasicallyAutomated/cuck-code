# Connect billing

Billing is capability `billing` (`config/capabilities.ts`): plans, usage meters and limits, plan gates, the
payment method and invoices. The template holds the UI and the contract (`src/api/contract/billing.ts`) with a
mock; the **payment provider is the backend's**. The app never sees card data: a plan change that needs payment
answers the provider's hosted checkout URL, and "Update" opens the provider's customer portal. Stripe, Paddle,
Lemon Squeezy and Chargebee all work this way; no provider SDK ships in the app.

## What is where

| Piece                                                                | Where                                                                                                                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoints, types (`Plan`, `Subscription`, `Entitlements`, `Invoice`) | `src/api/contract/billing.ts`; zod in `src/api/worker/http/billing.ts`                                                                                           |
| Mock data and behaviour                                              | `src/mocks/billing.mock.ts`, `src/api/worker/mock/billing.ts`                                                                                                    |
| Queries, gates, limits, the plans dialog, sections                   | `src/app/billing/` (`src/app/billing/use-billing.tsx`, `src/app/billing/PlansHost.tsx`, `src/app/billing/PlanSection.tsx`, `src/app/billing/BillingSection.tsx`) |
| Meter and gate names and formats (registries)                        | `src/app/billing/meters.ts`                                                                                                                                      |
| The visuals                                                          | `packages/ui/src/Billing/` (PricingTable, PlanCard, UsageMeterList, LimitNotice, InvoiceList, …)                                                                 |
| Copy                                                                 | `src/copy/en/billing.ts` (and `src/copy/de/billing.ts`)                                                                                                          |

The flows:

- **Plans dialog** (`?plans`, `?plans=<reason>`): opened by Settings › Plan and usage › Change plan, by a limit
  notice's Upgrade (`?plans=messages`) and by a plan gate (`?plans=attachments`); the reason shows as a callout.
  Monthly / Yearly shows while the flag `billing.annualPlans` is on.
- **Plan change:** `POST /v1/billing/subscription` answers `changed` (now), `scheduled` (at the period's end,
  `pendingChange`) or `checkout` (`url`: the app opens it in the browser). The provider returns the user to
  `?checkout=success` or `?checkout=cancel`; the app toasts, refetches billing and drops the param. The
  subscription and entitlements also refetch when the window regains focus.
- **Limits** (`billing.limits`): `useUsageLimitNotice(meters)` gives a LimitNotice — a warning from 80 % of a
  meter, a hard stop with Upgrade at 100 % — and `blocked`. The chat composer watches `messages` and `tokens` (Send
  is off when blocked), Files watches `storage` (Upload is off when blocked). The client stop is a courtesy: the
  server refuses too (`limit_reached`, HTTP 402).
- **Plan gates:** `useEntitlement(key)` → `{ allowed, upgrade }`. Allowed while billing is off and while the
  entitlements load or fail. Example: the chat composer's Attach opens the plans when `attachments` is not
  included.

## Steps

1. **Pick the provider** and create its products and prices; give each plan an id the API answers in `Plan.id`.
2. **Serve the endpoints** in [api-contract › Billing](../api-contract.md#billing) with these shapes (the mock data
   are the fixtures). `docs/openapi.json` has the schemas.
3. **Return URLs:** create checkout sessions with `success_url` = the app's URL + `?checkout=success` and
   `cancel_url` = `?checkout=cancel` (the web app's origin; the desktop app's users finish in their browser, and
   the app refetches on focus).
4. **CSP and links:** the app opens provider pages with `Platform.openExternal` (allowlisted https only); nothing
   to add to `connect-src`, because no request goes to the provider from the app.
5. **Turn it on for real:** `API_MODE = 'http'` (`config/app.config.ts`), then try every flow against the
   provider's test mode.

## Backend checklist

- **Webhooks are the source of truth.** Verify every webhook's signature with the provider's signing secret (raw
  body, constant-time compare, a tolerance on the timestamp) and answer 2xx fast; process asynchronously.
- **Idempotency:** store each event id; a redelivered event changes nothing. Events arrive out of order: compare
  the object's own timestamps or version before overwriting.
- **Events to handle** (Stripe names; others map one to one): `checkout.session.completed` (link the customer,
  start the subscription), `customer.subscription.created` / `updated` / `deleted` (plan, status, period end,
  `pendingChange`, cancellation), `invoice.paid` / `invoice.payment_failed` (status `past_due`, dunning emails),
  `customer.updated` / `payment_method.attached` (the card summary for `paymentMethod`).
- **Entitlements:** recompute `GET /v1/billing/entitlements` from the plan after every change; meter usage
  server-side (messages, tokens per model response, stored bytes, seats) and reset monthly meters at `resetsAt`.
- **Enforce limits on the server:** answer `limit_reached` (HTTP 402) when a metered action would pass its limit,
  so an old client or a script cannot exceed it.
- **Downgrades:** schedule them at the period's end (`scheduled`) unless the product refunds; what is over the new
  limits stays readable but cannot grow.
- **Proration and taxes** are the provider's (tax ids and the billing address live in its portal).
- **Portal sessions** are short-lived and per user: create one on each `POST /v1/billing/portal`.
- **Invoices:** serve the provider's hosted invoice URL; never proxy the PDFs.
- **Seats** (team plans): count members; the Team plan's invite flow (Wave 7) checks `seats` before inviting.
- **Never log card data or full webhook payloads;** log event ids and types.

## Add a meter or a plan gate

1. Add its id to `METER_IDS` (or `ENTITLEMENT_KEYS`) in `src/api/contract/billing.ts`; the zod enums follow.
2. Add its entry to `METERS` (or `ENTITLEMENT_LABELS`) in `src/app/billing/meters.ts` (the compiler points there)
   and its name in `src/copy/en/billing.ts` (`meters.*` / `entitlements.*`) and `src/copy/de/billing.ts`.
3. Add it to every plan and usage fixture in `src/mocks/billing.mock.ts`; `pnpm contract:openapi`.
4. Use it: `useUsageLimitNotice(['newMeter'])` where the metered action is, or `useEntitlement('newKey')`.

## Remove billing

Set `billing.enabled` to `false` to switch it off. To delete it: `src/app/billing/`, its mounts (the `PlansHost`
line in `src/app/shell/essentials.tsx`, the two billing entries in `src/app/shell/settings-sections.ts`), the
`useComposerPlan` hook and its uses in the chat (`src/features/chat/composer/use-plan.ts`, ConversationView,
NewChatView, the Composer's `notice` and `onAttachLocked`), the storage notice on the Files tab's page,
the billing API (contract, HTTP, mock, mock data and their aggregator lines), `src/copy/*/billing.ts`, the
`packages/ui/src/Billing/` components (`pnpm component:remove <Name>` each), `tests/unit/billing/`,
`tests/unit/features/chat/plan-limits.test.tsx`, `tests/e2e/shell/billing.spec.ts`, the `billing.*` analytics
events, the flag `billing.annualPlans`, and then the `billing` group. `pnpm contract:openapi`.

## Tests to add

- A new meter or gate: a unit test of the screen that reacts to it (on and off), like
  `tests/unit/features/chat/plan-limits.test.tsx`.
- A new flow in the plans dialog: `tests/unit/billing/plans.test.tsx` and `tests/e2e/shell/billing.spec.ts`.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
