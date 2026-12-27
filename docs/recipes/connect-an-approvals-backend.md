<!-- feature-file: approvals -->

# Connect an approvals backend

The approvals center, the chat's approval cards, the mail send gate and the coding agent's permission prompts speak
one contract: `src/api/contract/approval-requests.ts` (the record) and `src/api/contract/approvals.ts` (17
endpoints, schemas in `src/api/worker/http/approvals.ts`, the mock in `src/api/worker/mock/approvals.ts` over
`src/mocks/approvals.mock.ts`). The shapes and rules are in [api-contract › Approvals](../api-contract.md#approvals).

The reference server implements every step below in `server/features/approvals/`: read it next to this checklist ([backend overview](../backend/README.md)).

**The server decides; the app only asks.** Whatever the app shows (risk, buttons, bulk, one tap), the backend
enforces the same rules again, because an agent, a plugin or a stolen token can call the API directly.

## Steps

1. **Serve the endpoints** with the contract's shapes ([connect-a-real-backend](connect-a-real-backend.md) first:
   base URL, CSP, auth). `pnpm check:backend --url <staging> --writes --area approvals` probes yours
   (`scripts/check-backend/probes/approvals.ts`, [verify-your-backend](verify-your-backend.md));
   `pnpm check:backend --url <the engine> --token <launch token> --area approvals` runs the same kit against the
   engine.
2. **File requests** (`createApproval`): store the record with `argsHash` = sha256 (lower-case hex) of
   `canonicalArgs(args)`, the same function the app uses. Evaluate the trust policies first (`evaluateTrust` in
   `src/api/contract/approvals-policy.ts` is the pure engine; port it or call it): `execute` answers the record
   already approved, `dry_run` marks it `mode: 'dry_run'`, `ask` leaves it `pending` with `policy` saying why.
   Answer an `executionToken` once and keep only its hash. With a `conversationId`, write the record into that
   reply as an `approval_request` part.
3. **Decide** (`respondToApproval`, `respondToApprovals`):
   - refuse a stale `argsHash` (`conflict`), an unknown action, a missing required comment and edits that break
     `fields` (`validation`; the validator is `src/api/contract/approval-validate.ts`);
   - the session that filed a request can never decide it (`forbidden`): an agent never approves itself;
   - approving high or critical risk needs a recent sign-in (`reauth_required`, `needsRecentSignIn`); bulk and
     one-tap approval are for low risk only (`isLowRisk`), whatever the client sends;
   - store the decision with `approvedArgsHash` (the edited arguments' hash when edited) and, for a scope other
     than `once`, the grant (`tool`, `session`, `conversation`) your evaluation honours next time.
4. **Execute once** (`claimApprovalExecution`, `completeApprovalExecution`): the claim succeeds once, for an
   approved live request, with the token and an `argsHash` equal to `approvedArgsHash`, and answers the approved
   arguments; a dry run is never claimable. Move the record to `running`, then `done` or `failed`.
5. **Expire and escalate.** A job rejects pending requests past `expiresAt` (or approves, when `expiryAction` asks
   and the risk is low) and hands requests to the routing's `escalateTo` after its delay (`escalatedAt`). Delegation
   (`ApprovalRouting`'s `delegate`) assigns new requests to the delegate until its end.
6. **Trust policies and routing** (`listTrustPolicies`, `createTrustPolicy`, `updateTrustPolicy`,
   `deleteTrustPolicy`, `evaluateTrustPolicy`, `getApprovalRouting`, `updateApprovalRouting`): organisation
   policies are for admins (`org.manage`), a user's own for that user; evaluate them as below.
7. **Events, notifications and audit.** Every change publishes `resource.changed` `approval:<id>` and `approvals`
   (the app's lists, counts and cards refetch). A new or escalated request notifies its assignee (`kind: 'review'`,
   subject `{ kind: 'approval', id }`, deep link `approval/<id>`); a medium or higher risk notification never
   carries an Approve button. Write an audit entry for each request, decision, reassignment, execution, expiry,
   escalation and policy change (the `approval.*` and `trustPolicy.*` actions of `AUDIT_ACTIONS`).

## Policies

`evaluateTrust` decides, and the reference server, the mock and the app's "what would happen" panel all call it, so
they cannot disagree. Most specific wins:

1. a user's own policy beats the organisation's for the same subject;
2. the subject: a `tool` › the requester itself (`agent`, `assistant`, `automation`, `plugin`) › its `model` ›
   `default`;
3. inside the chosen policy, a tool override beats its level;
4. spend caps, rate caps and quiet hours only tighten (`autonomous` and `ask_risky` become ask); nothing loosens
   `dry_run`. With no policy at all the level is `DEFAULT_TRUST_LEVEL` (`ask_risky`).

The coding agent's permission modes are one more policy source: `PERMISSION_MODE_LEVELS` maps each mode onto a
level and `PERMISSION_ACTION_RISK` each kind of coding action onto a risk.

## Tests to add

- Your backend passes `pnpm check:backend --url <staging> --writes --area approvals`.
- The engine's own suite, `server/features/approvals/approvals-local.test.ts`, lists the rules above as tests: port the ones your backend owns.

**Done when:** the conformance kit passes for the approvals area, a request filed by your agent shows in the center
and its chat, and deciding it in either place runs the action exactly once.
