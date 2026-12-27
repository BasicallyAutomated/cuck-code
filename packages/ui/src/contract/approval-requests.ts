/**
 * Approval requests: a decision a person makes before an action runs (an agent's tool call, an automation's step, a
 * mail send, a coding command, a plugin's call, a payment). Shared building blocks (like ./agent-parts.ts): the
 * approvals API (./approvals.ts) stores them as first-class records, a chat reply carries one as an
 * `approval_request` MessagePart, and the library's ActionApprovalCard (packages/ui/src/Approval) draws either. The chat card
 * and the approvals center show THE SAME record (same id): deciding in one updates the other.
 *
 * Built to be extended without touching the library (docs/recipes/build-your-own-approval.md):
 *  - `preview.kind` is open: the client draws it with its preview registry (diff, command, email, calendar event,
 *    HTTP request, payment, file operation, form fields, plan, key-value); an UNKNOWN kind falls back to key-value;
 *  - `actions` are server-defined buttons (ids, labels, scopes, a confirmation step), each with an `effect`;
 *  - `fields` describes an "edit before approving" form (a JSON-schema subset) over `args`;
 *  - `meta` is a free bag a team's own preview or header reads.
 *
 * Enforcement is the server's (docs/recipes/connect-an-approvals-backend.md): an action runs only after a recorded
 * approval whose args hash matches (`argsHash`, `decision.approvedArgsHash`), through an execute-once token; the
 * session that asked can never decide; requests expire with an explicit default (reject).
 */
import type { Id, IsoTimestamp } from './app-contract.generated.ts';

/**
 * The approval contract's version. A record carries the version it was written with (`v`); a client reads every
 * version up to its own, and draws what it does not know (a newer preview kind, an unknown risk) with the fallbacks.
 */
export const APPROVAL_CONTRACT_VERSION = 1;

/** JSON object data (arguments, a preview's data, `meta`). Shown as data, never as markup. */
export type ApprovalData = Readonly<Record<string, unknown>>;

/**
 * How risky the action is. Open (a team may add levels: the library's risk registry styles them); the well-known
 * ones are KNOWN_APPROVAL_RISKS. The server treats an unknown level like `high`: never bulk-approved, never one-tap,
 * and approving it needs a recent sign-in.
 */
export type ApprovalRisk = string;

/** The levels the template ships, lowest first. */
export const KNOWN_APPROVAL_RISKS = ['low', 'medium', 'high', 'critical'] as const;
export type KnownApprovalRisk = (typeof KNOWN_APPROVAL_RISKS)[number];

/** Whether a risk is the lowest level (the only one bulk approval and one-tap approval accept). */
export const isLowRisk = (risk: ApprovalRisk): boolean => risk === 'low';

/** Whether approving needs a recent sign-in: high, critical, and any level the template does not know. */
export const needsRecentSignIn = (risk: ApprovalRisk): boolean => risk !== 'low' && risk !== 'medium';

/**
 * Where a request is in its life:
 *  - `pending`: waiting for a decision (counting down to `expiresAt`);
 *  - `approved` / `rejected`: decided (by a person, a policy or a grant: `decision.decidedBy`);
 *  - `expired`: nobody decided in time; `expiryAction` was applied (reject by default);
 *  - `cancelled`: the requester withdrew it;
 *  - `running` → `done` / `failed`: the approved action executed (its `execution`).
 */
export type ApprovalStatus =
  'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'running' | 'done' | 'failed';

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
  'cancelled',
  'running',
  'done',
  'failed',
] as const satisfies readonly ApprovalStatus[];

/** Whether the request still waits for a decision. */
export const isApprovalOpen = (status: ApprovalStatus): boolean => status === 'pending';

/**
 * `live`: an approved request may execute. `dry_run`: proposed only, NEVER executed (a "shadow mode" for a model you
 * don't trust yet): people still approve, edit or reject, and the agent learns the outcome, but the execution claim
 * is refused.
 */
export type ApprovalMode = 'live' | 'dry_run';

/** What a button does to the request. */
export type ApprovalEffect = 'approve' | 'reject';

/**
 * How long an approval holds: `once` (this request only), or "always" for the same tool within the `tool` (every
 * future call), `session` (this run) or `conversation`. An "always" approval is a grant the server records; later
 * matching requests are approved by it (`decidedBy.kind === 'grant'`).
 */
export type ApprovalScope = 'once' | 'tool' | 'session' | 'conversation';

export const APPROVAL_SCOPES = ['once', 'tool', 'session', 'conversation'] as const satisfies readonly ApprovalScope[];

/** A step the person takes before the button acts: type a phrase, or press and hold. */
export type ApprovalConfirm = 'typed' | 'hold';

/**
 * A button the request offers. The server defines them (ids are what `respondToApproval` names); the library's action
 * registry draws a known `id` (`approve`, `approve_always`, `reject`, …) with its own words, icon and shortcut, and a
 * custom one with `label` (data).
 */
export interface ApprovalActionDef {
  /** Unique within the request (`approve`, `reject`, `send_to_legal`). */
  readonly id: string;
  readonly effect: ApprovalEffect;
  /** The button's words for a custom action (data); a known id uses the catalog's. */
  readonly label?: string;
  /** "Always" scopes the button offers (a menu); absent = `once` only. */
  readonly scopes?: readonly ApprovalScope[];
  /** The decision must carry a comment (a reject that tells the agent why). */
  readonly requireComment?: boolean;
  /** A confirmation step before it acts (a payment's hold, a destructive action's typed phrase). */
  readonly confirm?: ApprovalConfirm;
  /** The phrase `typed` asks for (data: the resource's name); default: the catalog's "confirm". */
  readonly confirmPhrase?: string;
}

/** The two buttons every request has unless the server lists its own. */
export const DEFAULT_APPROVAL_ACTIONS: readonly ApprovalActionDef[] = [
  { id: 'approve', effect: 'approve' },
  { id: 'reject', effect: 'reject' },
];

/** What the request shows as "what it will do": a kind the preview registry draws, and its data. */
export interface ApprovalPreview {
  /**
   * Open: `diff`, `command`, `email`, `calendar_event`, `http_request`, `payment`, `file_operation`, `form`, `plan`,
   * `self_deploy`, `key_value` (KNOWN_APPROVAL_PREVIEW_KINDS), or a team's own. An unknown kind is drawn as key-value from `data`.
   */
  readonly kind: string;
  readonly data: unknown;
}

/** The preview kinds the library draws (packages/ui/src/Approval/previews). */
export const KNOWN_APPROVAL_PREVIEW_KINDS = [
  'diff',
  'command',
  'email',
  'calendar_event',
  'http_request',
  'payment',
  'file_operation',
  'form',
  'plan',
  'self_deploy',
  'key_value',
] as const;
export type KnownApprovalPreviewKind = (typeof KNOWN_APPROVAL_PREVIEW_KINDS)[number];

/** A unified-diff hunk (the coding tools' DiffHunk shape: ./agent-parts.ts). */
export interface ApprovalDiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  /** Each line starts with ' ', '+' or '-'. */
  readonly lines: readonly string[];
}

/**
 * The `data` each known preview kind reads. A preview whose data does not have its kind's shape is drawn as key-value
 * (so a malformed request still shows what it carries). Money is in micro-units (1 USD = 1_000_000).
 */
export interface ApprovalPreviewDataMap {
  readonly diff: { readonly path: string; readonly hunks: readonly ApprovalDiffHunk[] };
  readonly command: { readonly command: string; readonly cwd?: string };
  readonly email: {
    readonly to: readonly string[];
    readonly cc?: readonly string[];
    readonly subject: string;
    readonly body: string;
  };
  readonly calendar_event: {
    readonly title: string;
    readonly start: IsoTimestamp;
    readonly end: IsoTimestamp;
    readonly location?: string;
    readonly attendees?: readonly string[];
  };
  readonly http_request: {
    readonly method: string;
    readonly url: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  };
  readonly payment: {
    readonly payee: string;
    readonly amountMicros: number;
    readonly currency: string;
    readonly lines?: readonly { readonly label: string; readonly amountMicros: number }[];
    readonly method?: string;
  };
  readonly file_operation: {
    readonly operation: 'create' | 'write' | 'move' | 'copy' | 'delete';
    readonly paths: readonly string[];
    readonly destination?: string;
    readonly bytes?: number;
  };
  /** The arguments as a form shows them (titles from the request's `fields` when it has them). */
  readonly form: ApprovalData;
  readonly plan: {
    readonly steps: readonly string[];
    readonly questions?: readonly string[];
    readonly estimate?: string;
  };
  /**
   * An update of the app's own deployment (the deploy desk's `self` target): the builds, the commits between them
   * (subjects are data), each added migration and whether it can be undone, and what a rollback restores.
   */
  readonly self_deploy: ApprovalSelfDeployData;
  readonly key_value: ApprovalData;
}

/** One migration a self-deploy adds (`core/0004_x.sql`), and why it cannot be undone when it cannot. */
export interface ApprovalSelfDeployMigration {
  readonly name: string;
  readonly reversible: boolean;
  readonly reasons: readonly string[];
}

export interface ApprovalSelfDeployData {
  /** The deployment's name, as its settings call it (data). */
  readonly target: string;
  /** The build that runs now and the one the card deploys (`cc-<12 hex>`). */
  readonly from: string;
  readonly to: string;
  /** The first commits between them (short hash and subject); `commitCount` is the whole count. */
  readonly commits: readonly { readonly sha: string; readonly subject: string }[];
  readonly commitCount: number;
  readonly migrations: readonly ApprovalSelfDeployMigration[];
  readonly reversible: boolean;
  /** The data copy a not-reversible update takes before anything changes (its file name), else null. */
  readonly snapshot: string | null;
  /** Where the new build is made (a machine's name), and its caps as text (data), or null. */
  readonly buildHost: string | null;
  readonly buildCaps: string | null;
  /** How long the new version has to pass its health gate before the old one comes back. */
  readonly gateMinutes: number;
  /** The card asks for the deploy runner's authenticator code. */
  readonly codeRequired: boolean;
}

/** A field type of the edit form (the library's field registry draws each; `widget` picks a custom one). */
export type ApprovalFieldType = 'string' | 'number' | 'integer' | 'boolean' | 'array';

/**
 * One editable argument: a JSON-schema subset. `format` refines a string (`multiline`, `email`, `date-time`, `uri`);
 * `enum` makes a choice; `items` describes an array's members (strings: a tag list).
 */
export interface ApprovalFieldSchema {
  readonly type: ApprovalFieldType;
  /** The field's label (data). */
  readonly title?: string;
  readonly description?: string;
  readonly format?: string;
  readonly enum?: readonly (string | number)[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly maxLength?: number;
  readonly items?: { readonly type: 'string' | 'number' };
  /** A team's own widget by name (registered in the library's field registry); unknown → by `type`. */
  readonly widget?: string;
  /** Shown but not editable. */
  readonly readOnly?: boolean;
}

/** The "edit before approving" form over `args`: which arguments may change, and how. */
export interface ApprovalFieldsSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, ApprovalFieldSchema>>;
  readonly required?: readonly string[];
}

/**
 * Who asked. `kind` is what made the request (an agent, a background run's model, an automation, a plugin, the mail
 * send gate, the coding tool host, a person). `ownerId` is the person responsible for it (routing's default).
 */
export interface ApprovalRequester {
  readonly kind: 'agent' | 'model' | 'assistant' | 'automation' | 'plugin' | 'mail' | 'code' | 'user' | 'system';
  /** The agent, model, automation or plugin id (data). */
  readonly id: string;
  /** Its display name (data: "Inbox assistant"). */
  readonly name: string;
  /** The model it runs on, when it is one (`provider/model`). */
  readonly model?: string;
  readonly ownerId?: Id;
}

/** A background run the request belongs to: the center groups by it. */
export interface ApprovalRun {
  readonly id: Id;
  readonly title: string;
}

/** Who should decide: a person, a role's queue, or the requester's owner. */
export interface ApprovalAssignee {
  readonly kind: 'user' | 'role';
  readonly id: Id;
  /** Display name (data). */
  readonly name: string;
}

/** Who decided: a person, a trust policy, an earlier "always" grant, or the clock (expiry). */
export interface ApprovalDecider {
  readonly kind: 'user' | 'policy' | 'grant' | 'expiry';
  /** The user, policy or grant id; null for expiry. */
  readonly id: Id | null;
  /** Display name (data); null when the copy names it (a policy, the clock). */
  readonly name: string | null;
}

/** The decision as recorded (and as the agent receives it). */
export interface ApprovalDecision {
  readonly actionId: string;
  readonly effect: ApprovalEffect;
  readonly scope: ApprovalScope;
  /** The arguments the person changed before approving (null: approved as asked). */
  readonly editedArgs: ApprovalData | null;
  /** Sent back to the agent with the decision (data). */
  readonly comment: string | null;
  /** A custom action's extra answer (data). */
  readonly payload: ApprovalData | null;
  readonly decidedBy: ApprovalDecider;
  readonly decidedAt: IsoTimestamp;
  /**
   * The hash of the arguments that were approved (the edited ones, else the asked ones): execution must present
   * exactly this (`claimApprovalExecution`). Null for a rejection.
   */
  readonly approvedArgsHash: string | null;
}

/** What happened when the approved action ran. */
export interface ApprovalExecution {
  readonly status: 'running' | 'done' | 'failed';
  readonly startedAt: IsoTimestamp;
  readonly finishedAt: IsoTimestamp | null;
  /** One line or JSON text: what it did (data). */
  readonly result: string | null;
  readonly error: string | null;
}

/** The trust levels (./approvals.ts › TrustPolicy). */
export type TrustLevel = 'autonomous' | 'ask_risky' | 'ask_all' | 'dry_run';

export const TRUST_LEVELS = ['autonomous', 'ask_risky', 'ask_all', 'dry_run'] as const satisfies readonly TrustLevel[];

/** Why a request was asked (or decided without asking). */
export type TrustReason =
  | 'autonomous'
  | 'risky'
  | 'ask_all'
  | 'dry_run'
  | 'tool_override'
  | 'spend_cap'
  | 'rate_cap'
  | 'quiet_hours'
  | 'grant'
  | 'no_policy';

export const TRUST_REASONS = [
  'autonomous',
  'risky',
  'ask_all',
  'dry_run',
  'tool_override',
  'spend_cap',
  'rate_cap',
  'quiet_hours',
  'grant',
  'no_policy',
] as const satisfies readonly TrustReason[];

/** The policy that decided to ask (shown as "Asked because …"). */
export interface ApprovalPolicyNote {
  readonly level: TrustLevel;
  /** The policy that applied (null: the built-in default). */
  readonly policyId: Id | null;
  readonly reason: TrustReason;
}

/** One approval request, as the server holds it. Text fields are data, rendered as-is. */
export interface ApprovalRequest {
  readonly id: Id;
  /** The contract version it was written with (APPROVAL_CONTRACT_VERSION). */
  readonly v: number;
  /** The tool or action (`mail.send`, `cmd.run`, `calendar.create_event`). */
  readonly tool: string;
  /** One line: what it will do ("Send a reply to Dana Reyes"). */
  readonly title: string;
  /** Why the agent wants it (data), when it said. */
  readonly reason: string | null;
  /** The arguments the action will run with. */
  readonly args: ApprovalData;
  /** sha256 (hex) of `canonicalArgs(args)`: a decision names it, so nobody approves arguments they did not see. */
  readonly argsHash: string;
  readonly preview: ApprovalPreview;
  readonly risk: ApprovalRisk;
  /** What made it: `agent`, `automation`, `mail`, `code`, `plugin`, `vault`, `computer_use`, `chat` (open). */
  readonly source: string;
  readonly requester: ApprovalRequester;
  readonly run: ApprovalRun | null;
  /** The conversation (and message) whose reply carries it as a part, if one does. */
  readonly conversationId: Id | null;
  readonly messageId: Id | null;
  readonly actions: readonly ApprovalActionDef[];
  readonly fields: ApprovalFieldsSchema | null;
  /** A free bag for a team's own preview or header (data). */
  readonly meta: ApprovalData;
  readonly mode: ApprovalMode;
  readonly status: ApprovalStatus;
  readonly assignee: ApprovalAssignee | null;
  readonly createdAt: IsoTimestamp;
  /** When it expires (null: never); `expiryAction` is applied then. */
  readonly expiresAt: IsoTimestamp | null;
  /** What expiry does: reject (the default) or approve (a low-risk request only). */
  readonly expiryAction: ApprovalEffect;
  /** Set when routing escalated it (to `assignee`). */
  readonly escalatedAt: IsoTimestamp | null;
  readonly decision: ApprovalDecision | null;
  readonly execution: ApprovalExecution | null;
  /** Why it was asked; null when it was not evaluated (a request filed without a policy). */
  readonly policy: ApprovalPolicyNote | null;
}

/**
 * The arguments as one canonical JSON text (object keys sorted at every depth, no spaces): what `argsHash` hashes
 * (sha256, lower-case hex). The server and every client compute it the same way.
 */
export function canonicalArgs(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item: unknown) => canonicalArgs(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalArgs(item)}`).join(',')}}`;
}

/**
 * A chat reply's approval: the record itself (self-describing: everything the card shows is in it). The stream
 * re-sends the part as the record changes, and realtime `approval.updated` carries the same record to every view.
 * Shown while `approvals.enabled` is on.
 */
export interface ApprovalRequestPart {
  readonly type: 'approval_request';
  readonly approval: ApprovalRequest;
}
