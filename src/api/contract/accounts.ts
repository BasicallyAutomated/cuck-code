/**
 * The AI accounts API (Settings › My AI accounts, Admin › AI accounts, a project's "Billed to"; design: § AI accounts).
 *
 * An account wraps ONE credential (an API key of any vendor), or names a Claude subscription (`claude-subscription`:
 * pass-through only, see `ClaudeAccountAssignment`; this server never holds its sign-in). SECRETS CROSS THIS CONTRACT ONCE, INWARD: a create or a replace carries the key; nothing the
 * API answers ever carries it, only `secretHint` (`…4f2a`). The server stores it sealed (AES-256-GCM) and no model,
 * transcript or log sees it. ONE named exception (kept, owner reading 2026-11-17, A4e.5/A4h.5): `openClaudeKey` hands
 * a person THEIR OWN Anthropic key when it is the project's Claude Code account for them (the project's own
 * assignment, or the app default they set themselves), so `claude` on their own machine runs on it (A4h.5). Nothing
 * else ever leaves: no organisation key, no other project's key, nothing for a subscription or an unassigned project.
 * It is never replayed from an Idempotency-Key store, is rate-limited, and is never stored by the caller: the CLI holds
 * it in memory and puts it in that one Claude Code's environment, never its own, a file or a printed line.
 *
 * Pools: each place (project, organisation, person, the server default) may hold an ordered list of accounts. The most
 * specific pool wins and work is STRICT inside it: it never borrows an account outside the pool unless the pool names
 * a fallback pool, and then each borrowed call is marked on its ledger row. When every account in the pool is used up
 * the work parks with a notice; it never quietly moves to another company's account.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { ModelVendor } from './models.ts';
import type { CodeTerminal } from './code.ts';

/**
 * An account's kind: a key, or a subscription a harness's own CLI signs in to in a terminal (./chat-harnesses.ts,
 * `ChatHarnessSignInMethod` `terminal`). `chatgpt-subscription` (the Codex harness) is a person's own ChatGPT plan,
 * signed in through Codex's own login under the account's own `CODEX_HOME`: vendor `openai-compatible`, scope
 * `person`, no secret, like a Claude subscription. Only the unmodified `codex` binary uses it; it never answers one
 * of this app's own API calls.
 */
export const AI_ACCOUNT_KINDS = ['api-key', 'claude-subscription', 'chatgpt-subscription'] as const;
export type AiAccountKind = (typeof AI_ACCOUNT_KINDS)[number];
/** Whose account it is: the organisation's (managed by an admin) or one person's. */
export type AiAccountScope = 'organization' | 'person';
export type AiBudgetWindow = 'day' | 'week' | 'month';
export type AiLimitReason = 'rate-limit' | 'billing' | 'budget' | 'usage-limit' | 'key-rejected';

export type AiAccountStatus =
  | { readonly kind: 'active' }
  | {
      readonly kind: 'limited';
      readonly until: IsoTimestamp;
      readonly reason: AiLimitReason;
      /** When the limit began (the first refusal of a refused key); absent when unknown. */
      readonly since?: IsoTimestamp;
      /**
       * A refused key (`key-rejected`) is held only while its vendor still refuses it: it is asked again this often
       * (2 minutes for a server on the person's own machine or network, 15 for a hosted vendor), and the hold ends
       * as soon as it answers. `until` is the next check.
       */
      readonly recheckMinutes?: number;
    }
  | { readonly kind: 'over-budget'; readonly until: IsoTimestamp | null }
  | { readonly kind: 'revoked' };

export interface AiAccountBudget {
  readonly limit: number;
  readonly currency: 'USD';
  readonly window: AiBudgetWindow;
}

/** Who may use an account besides its owner. DENY wins over ALLOW. */
export type AiRuleSubject = 'person' | 'role' | 'everyone';
export interface AiAccountRule {
  readonly subject: AiRuleSubject;
  /** The person's or role's id; null for `everyone`. */
  readonly subjectId: Id | null;
  readonly effect: 'allow' | 'deny';
}

export interface AiAccount {
  readonly id: Id;
  readonly label: string;
  readonly kind: AiAccountKind;
  readonly vendor: ModelVendor;
  readonly scope: AiAccountScope;
  /** The person, for a personal account; null for the organisation's. */
  readonly ownerUserId: Id | null;
  /** `…4f2a`: the last four characters of the key, or '' when it is too short to show any safely. NEVER the key. */
  readonly secretHint: string;
  /** The vendor's API base when it is not the default (a proxy, a self-hosted server). */
  readonly baseUrl: string | null;
  /** Catalogue model ids this account serves; empty: every model of its vendor. */
  readonly serves: readonly string[];
  readonly status: AiAccountStatus;
  readonly budget: AiAccountBudget | null;
  readonly rules: readonly AiAccountRule[];
  readonly createdAt: IsoTimestamp;
}

export interface AiAccountList {
  readonly accounts: readonly AiAccount[];
}

/**
 * `POST /v1/ai-accounts`: `secret` is write-only. An organisation account needs `org.manage`.
 *
 * `kind: 'claude-subscription'` (A4e.5) is a person's own Claude Pro or Max sign-in: vendor `anthropic`, scope
 * `person` (a subscription is one human's), and NO `secret`: the unmodified `claude` binary signs in under the
 * account's own config folder through Anthropic's own flow, and this server never reads or relays that sign-in.
 */
export interface CreateAiAccountRequest {
  readonly label: string;
  readonly vendor: ModelVendor;
  readonly scope: AiAccountScope;
  /** Default `api-key`. */
  readonly kind?: AiAccountKind;
  /** Required for an `api-key` account of a vendor that needs one; refused on a `claude-subscription`. */
  readonly secret?: string;
  readonly baseUrl?: string;
  readonly serves?: readonly string[];
  readonly budget?: AiAccountBudget;
}

export interface AiAccountPatch {
  readonly label?: string;
  /** A new key replaces the old one (write-only, as at create). */
  readonly secret?: string;
  readonly budget?: AiAccountBudget | null;
  readonly serves?: readonly string[];
  /** true revokes (the key is deleted from the vault); false restores an account that was not revoked for good. */
  readonly revoked?: boolean;
  readonly rules?: readonly AiAccountRule[];
}

/**
 * `POST /v1/ai-accounts/:accountId/key-check` ("Check now"): asks the vendor whether the account's key works (one
 * `GET <base>/models` with it, 5 s at most). `ok` lifts a "key refused" hold at once (`cleared`); `refused` keeps it;
 * a billing hold (out of credit) is lifted whatever the answer, on the person's word (`cleared`: the next call asks the
 * vendor, and a fresh refusal holds it again; a conversation's Resume account calls this too);
 * `unknown`: no answer either way (unreachable, a 5xx, a vendor with no key check). `detail` is the vendor's status and
 * the start of its answer, never the key.
 */
export interface AiAccountKeyCheck {
  readonly account: AiAccount;
  readonly check: {
    readonly outcome: 'ok' | 'refused' | 'unknown';
    readonly status: number | null;
    readonly detail: string;
    readonly at: IsoTimestamp;
  };
  readonly cleared: boolean;
}

export interface AiAccountGone {
  readonly id: Id;
}

export type AiPoolLevel = 'project' | 'organization' | 'person' | 'server';

export interface AiPoolRef {
  readonly level: AiPoolLevel;
  readonly ownerId: Id | null;
}

export interface AiPool extends AiPoolRef {
  /** Ordered: tried first to last. */
  readonly accountIds: readonly Id[];
  /** Null: strict. A named fallback pool is an explicit setting. */
  readonly borrowFrom: AiPoolRef | null;
}

export interface AiPoolList {
  readonly pools: readonly AiPool[];
}

/** `PUT /v1/ai-pools`: replaces one pool. A project or organisation pool needs `org.manage`; a person's own pool, no. */
export type SetAiPoolRequest = AiPool;

export interface AiBilledToQuery {
  /** The project to answer for; absent: the person's own default. */
  readonly projectId?: Id;
}

/** "Billed to": who pays right now for work in this place, or why nothing can. */
export interface AiBilledTo {
  readonly projectId: Id | null;
  readonly account: { readonly id: Id; readonly label: string; readonly vendor: ModelVendor } | null;
  readonly poolLevel: AiPoolLevel | null;
  /** Where in the pool it sits (0 = first). */
  readonly poolPosition: number | null;
  readonly borrowed: boolean;
  /** `parked`: every account is used up; `unassigned`: no pool applies. */
  readonly state: 'billing' | 'parked' | 'unassigned';
  readonly parkedUntil: IsoTimestamp | null;
}

/** The usage meter: measured use in the account's window. Vendors publish no remaining quota, and the meter says so. */
export interface AiAccountUsage {
  readonly accountId: Id;
  readonly windowFrom: IsoTimestamp;
  readonly windowTo: IsoTimestamp;
  readonly requests: number;
  /** Cost measured from the ledger in the window; null when no call in the window had a known price. */
  readonly spent: number | null;
  readonly currency: 'USD';
  /** Calls whose model had no known price (their cost is unknown, never zero). */
  readonly unpricedRequests: number;
  readonly budget: AiAccountBudget | null;
  readonly lastLimit: {
    readonly reason: AiLimitReason;
    readonly at: IsoTimestamp;
    readonly until: IsoTimestamp | null;
  } | null;
  /** When the account comes back, if it is limited now. */
  readonly resetsAt: IsoTimestamp | null;
  /** Always null: the vendor publishes no remaining quota for this kind of account. */
  readonly remaining: null;
}

/** A Claude account as an assignment names it: never a key or a key hint. */
export interface ClaudeAccountRef {
  readonly id: Id;
  readonly label: string;
  readonly kind: AiAccountKind;
}

/**
 * A project's Claude account for the signed-in person (A4e.5). In this project, the person's Claude Code runs (the
 * engine, its subagents, the `claude` launcher) run as this account ONLY. It is the project's own assignment, or, when
 * the project has none, the person's app default (`ClaudeDefaultAccount`) IF they set one. `account: null`: neither,
 * and Claude Code does not start there; nothing ever falls back to another account.
 */
export interface ClaudeAccountAssignment {
  readonly projectId: Id;
  /**
   * `kind`: a `claude-subscription` (signs in through Claude Code's own login, a flat price: "not billed"), or one of
   * the person's own Anthropic `api-key` accounts (billed to that key). This account is "Billed to" for Claude Code.
   */
  readonly account: ClaudeAccountRef | null;
  /** Where `account` comes from: the project's own assignment, the app default, or nowhere (`account` is null). */
  readonly source: 'project' | 'default' | null;
  /**
   * The person's choice for the project's sessions (2026-11-20): true (the default) runs them through Claude Code as `account` whenever there is one; false runs them on
   * this app's own agent, billed to the API pools, even with an account. `PUT …/:projectId/sessions` sets it.
   */
  readonly useForSessions: boolean;
  /**
   * What happens when `account` runs out of usage (2026-11-20), for the project's sessions and the subagents its work starts on Claude Code. Never another Claude
   * account. `PUT …/:projectId/sessions` sets it.
   */
  readonly whenOut: ClaudeWhenOut;
  /**
   * Where this person's sessions in the project run now: `claude-code` (as `account`, billed to it; a refusal there,
   * signed out or at its limit, is said plainly and never moves to the API) or `agent` (this app's own agent, billed
   * to the API pools: no account, or `useForSessions` false).
   */
  readonly sessions: 'claude-code' | 'agent';
}

/**
 * When the project's Claude account runs out of usage (Claude Code says so):
 *
 *  - `stop` (the default): the work stops and says so; it waits until the account resets.
 *  - `extra-usage`: Claude Code keeps being run as the account, which then uses the account's own extra usage (a
 *    setting of the person's Claude account, made in Claude Code; this app only keeps running the binary).
 *  - `api`: the work continues on this app's own agent, billed to the project's API pools and its model chain, and
 *    says so ("Claude account X ran out; continuing on the API") until the account resets.
 *
 * Never another Claude account: subscriptions are not pooled.
 */
export const CLAUDE_WHEN_OUT = ['stop', 'extra-usage', 'api'] as const;
export type ClaudeWhenOut = (typeof CLAUDE_WHEN_OUT)[number];

/**
 * `PUT /v1/ai-claude-accounts/:projectId/sessions`: run the project's sessions on its Claude account, or not, and what
 * happens when it runs out. Either may be left out (it stays as it was); at least one is given.
 */
export interface SetClaudeSessionsRequest {
  readonly useForSessions?: boolean;
  readonly whenOut?: ClaudeWhenOut;
}

/**
 * Claude Code on THIS SERVER'S machine (`GET /v1/ai-claude-code`): the official, unmodified `claude` binary the app's
 * sessions run (in the serve image, the pinned one it ships; on a person's own machine, the `claude` on PATH). Probed
 * at start and again when asked (`claude --version`); `installed: false` says plainly that sessions cannot use a
 * Claude account here yet.
 */
export interface ClaudeCodeInstall {
  readonly installed: boolean;
  /** `2.1.311`, or null when it is not installed. */
  readonly version: string | null;
  readonly checkedAt: IsoTimestamp;
}

/**
 * `POST /v1/ai-claude-sign-ins/:accountId/terminals`: a terminal on THIS SERVER'S machine that runs exactly Claude
 * Code's own `claude auth login` (or `claude auth logout`) under the account's own config folder, nothing else. The
 * person completes Anthropic's sign-in in it themselves (its link, then the code Anthropic shows them); this server
 * relays the keystrokes like any terminal and reads, stores or answers none of the sign-in (docs/w0/A0.7). Output
 * streams as `code.terminal.output` under the terminal's `projectId` (`claude-sign-in.<accountId>`).
 */
export interface OpenClaudeSignInTerminalRequest {
  readonly action: 'sign-in' | 'sign-out';
  readonly cols: number;
  readonly rows: number;
}

/**
 * `GET /v1/ai-claude-sign-ins/:accountId/terminals/:terminalId`: what Claude Code's sign-in terminal shows, read on the
 * server as plain text (2026-11-24). Only the person who opened it sees it.
 *
 *  - `stage`: `starting` (no link yet), `waiting-for-code` (the link is shown, or Claude Code asked for the code),
 *    `checking` (the code was sent), `signed-in`, `signed-out` (a sign-out that finished), `failed` (an error after
 *    the code, or Claude Code ended without signing in) or `unreadable` (for a minute there was no link to read, or no
 *    answer to the code: Claude Code shows something the card cannot read, so the person answers it in the terminal;
 *    the stage moves on again when the screen does).
 *  - `url`: the sign-in link Claude Code printed (an Anthropic OAuth page wins over any other https link), unwrapped
 *    when the program wrapped it; null until one is whole.
 *  - `lines`: the last few plain lines of the screen, with any code Claude Code echoed cut away.
 */
export interface ClaudeSignInProgress {
  readonly terminalId: Id;
  readonly accountId: Id;
  readonly action: 'sign-in' | 'sign-out';
  readonly stage: 'starting' | 'waiting-for-code' | 'checking' | 'signed-in' | 'signed-out' | 'failed' | 'unreadable';
  readonly url: string | null;
  readonly promptSeen: boolean;
  readonly lines: readonly string[];
  readonly exited: boolean;
  readonly exitCode: number | null;
  /**
   * A device-code sign-in (Codex's `codex login --device-auth`): the one-time code the person enters on the provider's
   * page, shown with `url`. Set, there is no code to paste back here: the CLI signs in by itself once it is entered.
   * Absent: a sign-in that asks for a code back (Claude Code's).
   */
  readonly deviceCode?: string | null;
}

/**
 * `POST /v1/ai-claude-sign-ins/:accountId/terminals/:terminalId/code`: the code Anthropic's page showed, which the
 * server types into Claude Code (each character, then Enter) straight to the program, never through the page's
 * terminal. Trimmed, 4 to 2,048 characters of letters, digits and `-._~#=+/:`; never logged, kept or echoed back.
 * Refused unless the terminal is the caller's and waiting for a code. Answers the progress after sending.
 */
export interface SendClaudeSignInCodeRequest {
  readonly code: string;
}

/**
 * The person's app default Claude account (`GET`/`PUT /v1/ai-claude-default`; 2026-11-17): what a project with NO account of its own runs Claude Code as. Used only when set; a project's own
 * assignment always wins. `account: null`: no default, so an unassigned project is refused.
 */
export interface ClaudeDefaultAccount {
  readonly account: ClaudeAccountRef | null;
}

/**
 * `PUT /v1/ai-claude-accounts/:projectId`: one of the person's own `claude-subscription` accounts or own Anthropic
 * `api-key` accounts, or null to clear. Per project AND per person: another member's choice is never seen or changed.
 */
export interface SetClaudeAccountRequest {
  readonly accountId: Id | null;
}

/**
 * Subscription rollover (A4e.6): moving to another Claude account when one hits its limit. Not available (owner
 * decision D12; docs/w0/A0.7: Anthropic's terms may forbid it): the answer is always `not_available`, and a spent
 * subscription parks its work.
 */
export interface ClaudeRolloverStatus {
  readonly state: 'not_available';
  readonly reason: 'terms';
}

/**
 * Whether a Claude account is signed in for Claude Code on THIS SERVER'S machine (`GET /v1/ai-claude-sign-ins/:id`).
 * Found by asking the unmodified `claude` binary itself (`claude auth status`) under the account's own config folder,
 * keeping only its yes or no: this server never opens anything in that folder (docs/w0/A0.7).
 *
 *  - `api-key`: an API-key account, which has nothing to sign in.
 *  - `not-installed`: no `claude` here (`claude --version` failed); `claudeCodeVersion` is then null.
 *  - `unknown`: the binary answered something else.
 *
 * `signInCommand` is what the person runs in a terminal on that machine: Claude Code's own sign-in, under the account's
 * folder (null for an API key). The person signs in themselves; nothing is relayed through this server.
 */
export interface ClaudeSignInState {
  readonly accountId: Id;
  readonly state: 'signed-in' | 'not-signed-in' | 'not-installed' | 'unknown' | 'api-key';
  readonly claudeCodeVersion: string | null;
  readonly signInCommand: string | null;
  /**
   * The account's own config folder on this server's machine (null for an API key): where `<command> claude` on this
   * machine signs it in and starts Claude Code, the same folder the app's own runs use (one sign-in for both).
   */
  readonly configFolder: string | null;
}

/**
 * `POST /v1/ai-claude-accounts/:projectId/key`: the person's own Anthropic key that is the project's Claude account for
 * them (its own assignment, or the app default they set), for `claude` on their own machine (see the header).
 */
export interface ClaudeLaunchKey {
  readonly projectId: Id;
  readonly accountId: Id;
  readonly label: string;
  readonly key: string;
}

/**
 * `GET /v1/ai-claude-accounts/:projectId/launch`: where `<command> claude` starts Claude Code on THIS machine
 * (2026-11-20): the project's Claude account (as `getClaudeAccount` resolves it), that account's
 * own config folder on this machine (the folder this app's own Claude Code runs use, so a terminal and the app share
 * its sign-in and its sessions, and the terminal's transcripts show here), and the project's folder. Folders are null
 * when there is no account.
 */
export interface ClaudeLaunchPlace {
  readonly projectId: Id;
  readonly account: ClaudeAccountRef | null;
  readonly configFolder: string | null;
  readonly projectFolder: string | null;
}

export const accountsApi = defineApi({
  endpoints: {
    listAiAccounts: endpoint.get('/v1/ai-accounts').returns<AiAccountList>(),
    createAiAccount: endpoint.post('/v1/ai-accounts').body<CreateAiAccountRequest>().returns<AiAccount>(),
    updateAiAccount: endpoint.patch('/v1/ai-accounts/:accountId').body<AiAccountPatch>().returns<AiAccount>(),
    deleteAiAccount: endpoint.delete('/v1/ai-accounts/:accountId').returns<AiAccountGone>(),
    getAiAccountUsage: endpoint.get('/v1/ai-accounts/:accountId/usage').returns<AiAccountUsage>(),
    checkAiAccountKey: endpoint.post('/v1/ai-accounts/:accountId/key-check').returns<AiAccountKeyCheck>(),
    listAiPools: endpoint.get('/v1/ai-pools').returns<AiPoolList>(),
    setAiPool: endpoint.put('/v1/ai-pools').body<SetAiPoolRequest>().returns<AiPool>(),
    getAiBilledTo: endpoint.get('/v1/ai-billed-to').query<AiBilledToQuery>().returns<AiBilledTo>(),
    getClaudeAccount: endpoint.get('/v1/ai-claude-accounts/:projectId').returns<ClaudeAccountAssignment>(),
    setClaudeAccount: endpoint
      .put('/v1/ai-claude-accounts/:projectId')
      .body<SetClaudeAccountRequest>()
      .returns<ClaudeAccountAssignment>(),
    getClaudeRollover: endpoint.get('/v1/ai-claude-rollover').returns<ClaudeRolloverStatus>(),
    getClaudeSignIn: endpoint.get('/v1/ai-claude-sign-ins/:accountId').returns<ClaudeSignInState>(),
    openClaudeKey: endpoint.post('/v1/ai-claude-accounts/:projectId/key').returns<ClaudeLaunchKey>(),
    getClaudeDefault: endpoint.get('/v1/ai-claude-default').returns<ClaudeDefaultAccount>(),
    setClaudeDefault: endpoint
      .put('/v1/ai-claude-default')
      .body<SetClaudeAccountRequest>()
      .returns<ClaudeDefaultAccount>(),
    setClaudeSessions: endpoint
      .put('/v1/ai-claude-accounts/:projectId/sessions')
      .body<SetClaudeSessionsRequest>()
      .returns<ClaudeAccountAssignment>(),
    getClaudeCode: endpoint.get('/v1/ai-claude-code').returns<ClaudeCodeInstall>(),
    getClaudeLaunch: endpoint.get('/v1/ai-claude-accounts/:projectId/launch').returns<ClaudeLaunchPlace>(),
    openClaudeSignInTerminal: endpoint
      .post('/v1/ai-claude-sign-ins/:accountId/terminals')
      .body<OpenClaudeSignInTerminalRequest>()
      .returns<CodeTerminal>(),
    closeClaudeSignInTerminal: endpoint
      .delete('/v1/ai-claude-sign-ins/:accountId/terminals/:terminalId')
      .returns<CodeTerminal>(),
    getClaudeSignInProgress: endpoint
      .get('/v1/ai-claude-sign-ins/:accountId/terminals/:terminalId')
      .returns<ClaudeSignInProgress>(),
    sendClaudeSignInCode: endpoint
      .post('/v1/ai-claude-sign-ins/:accountId/terminals/:terminalId/code')
      .body<SendClaudeSignInCodeRequest>()
      .returns<ClaudeSignInProgress>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listAiAccounts: (options?: RequestOptions) => request('listAiAccounts', {}, options),
    createAiAccount: (body: CreateAiAccountRequest, options?: RequestOptions) =>
      request('createAiAccount', { body }, options),
    updateAiAccount: (accountId: Id, body: AiAccountPatch, options?: RequestOptions) =>
      request('updateAiAccount', { path: { accountId }, body }, options),
    deleteAiAccount: (accountId: Id, options?: RequestOptions) =>
      request('deleteAiAccount', { path: { accountId } }, options),
    getAiAccountUsage: (accountId: Id, options?: RequestOptions) =>
      request('getAiAccountUsage', { path: { accountId } }, options),
    checkAiAccountKey: (accountId: Id, options?: RequestOptions) =>
      request('checkAiAccountKey', { path: { accountId } }, options),
    listAiPools: (options?: RequestOptions) => request('listAiPools', {}, options),
    setAiPool: (body: SetAiPoolRequest, options?: RequestOptions) => request('setAiPool', { body }, options),
    getAiBilledTo: (query: AiBilledToQuery, options?: RequestOptions) => request('getAiBilledTo', { query }, options),
    getClaudeAccount: (projectId: Id, options?: RequestOptions) =>
      request('getClaudeAccount', { path: { projectId } }, options),
    setClaudeAccount: (projectId: Id, body: SetClaudeAccountRequest, options?: RequestOptions) =>
      request('setClaudeAccount', { path: { projectId }, body }, options),
    getClaudeRollover: (options?: RequestOptions) => request('getClaudeRollover', {}, options),
    getClaudeSignIn: (accountId: Id, options?: RequestOptions) =>
      request('getClaudeSignIn', { path: { accountId } }, options),
    openClaudeKey: (projectId: Id, options?: RequestOptions) =>
      request('openClaudeKey', { path: { projectId } }, options),
    getClaudeDefault: (options?: RequestOptions) => request('getClaudeDefault', {}, options),
    setClaudeDefault: (body: SetClaudeAccountRequest, options?: RequestOptions) =>
      request('setClaudeDefault', { body }, options),
    setClaudeSessions: (projectId: Id, body: SetClaudeSessionsRequest, options?: RequestOptions) =>
      request('setClaudeSessions', { path: { projectId }, body }, options),
    getClaudeCode: (options?: RequestOptions) => request('getClaudeCode', {}, options),
    getClaudeLaunch: (projectId: Id, options?: RequestOptions) =>
      request('getClaudeLaunch', { path: { projectId } }, options),
    openClaudeSignInTerminal: (accountId: Id, body: OpenClaudeSignInTerminalRequest, options?: RequestOptions) =>
      request('openClaudeSignInTerminal', { path: { accountId }, body }, options),
    closeClaudeSignInTerminal: (accountId: Id, terminalId: Id, options?: RequestOptions) =>
      request('closeClaudeSignInTerminal', { path: { accountId, terminalId } }, options),
    getClaudeSignInProgress: (accountId: Id, terminalId: Id, options?: RequestOptions) =>
      request('getClaudeSignInProgress', { path: { accountId, terminalId } }, options),
    sendClaudeSignInCode: (
      accountId: Id,
      terminalId: Id,
      body: SendClaudeSignInCodeRequest,
      options?: RequestOptions,
    ) => request('sendClaudeSignInCode', { path: { accountId, terminalId }, body }, options),
    // @gen:client
  }),
});
