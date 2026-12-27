/**
 * The AI accounts module (src/api/contract/accounts.ts; design § AI accounts): accounts that wrap a credential (keys
 * sealed in the vault, never answered), who may use them, the pools that say who pays for which work, "Billed to" and
 * the usage meter. The billing router (./billing.ts) is how a model call is paid for and recorded.
 *
 *   ./service.ts  accounts, rules, pools    ./vault.ts    the sealed credential store (the only reader of it)
 *   ./billing.ts  choose, stream, roll over, record      ./repo.ts     tables and views
 *
 * Secrets: create and update carry the key INWARD and are never replayed from an Idempotency-Key store
 * (`idempotent: false`), because a stored answer would be harmless but a stored request body would not be.
 */
import {
  aiAccountGoneSchema,
  aiAccountKeyCheckSchema,
  aiAccountListSchema,
  aiAccountPatchSchema,
  aiAccountSchema,
  aiAccountUsageSchema,
  aiBilledToQuerySchema,
  aiBilledToSchema,
  aiPoolListSchema,
  aiPoolSchema,
  claudeAccountAssignmentSchema,
  claudeCodeInstallSchema,
  claudeLaunchPlaceSchema,
  claudeDefaultAccountSchema,
  claudeLaunchKeySchema,
  claudeSignInStateSchema,
  claudeRolloverStatusSchema,
  createAiAccountRequestSchema,
  openClaudeSignInTerminalRequestSchema,
  claudeSignInProgressSchema,
  sendClaudeSignInCodeRequestSchema,
  setClaudeAccountRequestSchema,
  setClaudeSessionsRequestSchema,
} from '../../../src/api/worker/http/accounts.ts';
import { codeTerminalSchema } from '../../../src/api/worker/http/code.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { closeSignInTerminal, openSignInTerminal, sendSignInCode, signInProgress } from './claude-terminal.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { openableProjects } from '../code/projects-service.ts';
import { detached } from '../../core/db/connection-guard.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { actorOf, envOf } from './context.ts';
import * as claude from './claude.ts';
import { claudeLaunchPlace, claudeSignInState, openLaunchKey } from './claude-launch.ts';
import { openForCode } from '../code/workspace.ts';
import { enginesRoot } from '../engines/accounts.ts';
import * as accounts from './service.ts';
import { seedDefaultPoolOnStart } from './seed.ts';
import { checkAccountKey, startKeyRecheck } from './key-recheck.ts';
import { accountModelSources } from './model-lists.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

/** Keys are guessable-input surfaces (a stuffed key list): limited per person. */
const writeLimit = { bucket: 'ai-accounts.write', limit: 200, windowSeconds: 3600 } as const;

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('accounts', [
  ['ai_claude_session_engines', 'project_id'],
  ['ai_claude_assignments', 'project_id'],
]);

/** Asks the vendors again, in the background: a saved, changed or deleted key changes which models are listed. */
function relist(services: AppServices): void {
  void services.models.refresh?.({ force: true }).catch((error: unknown) => {
    services.log.warn({ err: error }, 'the AI accounts’ model lists could not be read');
  });
}

/**
 * After a save: once the answer is sent, so the request's transaction has committed (asked inside it, the listing read
 * the accounts on the root handle and missed the account just saved: the guard's "stale read"), off its chain.
 */
const relisted = <T>(services: AppServices, ctx: Pick<HandlerContext, 'reply'>, answer: T): T => {
  ctx.reply.raw.once('finish', () => {
    detached(() => {
      relist(services);
    });
  });
  return answer;
};

export const accountsModule = defineModule({
  id: 'accounts',
  hooks: { releaseProject: PROJECT_ROWS.release },
  migrations: new URL('./migrations/', import.meta.url),
  // A fresh install's app default pays with the environment's keys, until the person sets it (./seed.ts).
  afterMigrate: async (services) => {
    await seedDefaultPoolOnStart(services);
    await PROJECT_ROWS.sweep(services);
    // The saved accounts' keys ask their vendors for their model lists too (./model-lists.ts), at each listing. The
    // first one runs once the server listens (core/server.ts), not here: a listing started mid-boot timed out while
    // the later modules' start-up held the event loop (2026-12-03), and the accounts' models were missing.
    services.models.setAccountSources?.(accountModelSources(services));
  },
  // A refused key is asked again while it is held (and every held key once at start: ./key-recheck.ts). A background
  // worker of this process, so it runs where the job worker runs (tests switch both off and call the pass directly).
  http(app, services) {
    let recheck: { stop(): void } | null = null;
    app.addHook('onReady', () => {
      if (services.config.JOBS_ENABLED) recheck = startKeyRecheck(services);
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      recheck?.stop();
      return Promise.resolve();
    });
  },
  routes(routes, services) {
    const env = (ctx: Parameters<typeof envOf>[0]) => envOf(ctx, services);
    routes.add('listAiAccounts', { response: aiAccountListSchema }, ({ ctx }) =>
      accounts.listAccounts(env(ctx), actorOf(signedIn(ctx))),
    );
    routes.add(
      'createAiAccount',
      { body: createAiAccountRequestSchema, response: aiAccountSchema, idempotent: false, rateLimit: writeLimit },
      async ({ body, ctx }) =>
        relisted(services, ctx, await accounts.createAccount(env(ctx), actorOf(signedIn(ctx)), body)),
    );
    routes.add(
      'updateAiAccount',
      { body: aiAccountPatchSchema, response: aiAccountSchema, idempotent: false, rateLimit: writeLimit },
      async ({ path, body, ctx }) =>
        relisted(services, ctx, await accounts.updateAccount(env(ctx), actorOf(signedIn(ctx)), path.accountId, body)),
    );
    routes.add('deleteAiAccount', { response: aiAccountGoneSchema }, async ({ path, ctx }) =>
      relisted(services, ctx, await accounts.deleteAccount(env(ctx), actorOf(signedIn(ctx)), path.accountId)),
    );
    routes.add('getAiAccountUsage', { response: aiAccountUsageSchema }, ({ path, ctx }) =>
      accounts.usage(env(ctx), actorOf(signedIn(ctx)), path.accountId),
    );
    // "Check now": one cheap call to the vendor with the account's key; a "key refused" hold ends when it answers.
    routes.add(
      'checkAiAccountKey',
      { response: aiAccountKeyCheckSchema, idempotent: false, rateLimit: writeLimit },
      ({ path, ctx }) => checkAccountKey(env(ctx), actorOf(signedIn(ctx)), path.accountId),
    );
    routes.add('listAiPools', { response: aiPoolListSchema }, ({ ctx }) =>
      accounts.listPools(env(ctx), actorOf(signedIn(ctx))),
    );
    routes.add('setAiPool', { body: aiPoolSchema, response: aiPoolSchema }, ({ body, ctx }) =>
      accounts.setPool(env(ctx), actorOf(signedIn(ctx)), body),
    );
    routes.add('getAiBilledTo', { query: aiBilledToQuerySchema, response: aiBilledToSchema }, ({ query, ctx }) =>
      accounts.billedTo(env(ctx), actorOf(signedIn(ctx)), query),
    );
    // A project's Claude account for the signed-in person (A4e.5): only a project they may open (an admin: any).
    const visibleTo = (ctx: HandlerContext) => {
      const principal = signedIn(ctx);
      return async (projectId: string) =>
        (await openableProjects(projectsDb(ctx.db), principal).where('p.id', '=', projectId).executeTakeFirst()) !==
        undefined;
    };
    routes.add('getClaudeAccount', { response: claudeAccountAssignmentSchema }, ({ path, ctx }) =>
      claude.getAssignment(env(ctx), actorOf(signedIn(ctx)), path.projectId, visibleTo(ctx)),
    );
    routes.add(
      'setClaudeAccount',
      { body: setClaudeAccountRequestSchema, response: claudeAccountAssignmentSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        claude.setAssignment(env(ctx), actorOf(signedIn(ctx)), path.projectId, body.accountId, visibleTo(ctx)),
    );
    // Whether the project's sessions run on its Claude account for this person, or on this app's agent (2026-11-20).
    routes.add(
      'setClaudeSessions',
      { body: setClaudeSessionsRequestSchema, response: claudeAccountAssignmentSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        claude.setSessions(env(ctx), actorOf(signedIn(ctx)), path.projectId, body, visibleTo(ctx)),
    );
    // Where `<command> claude` starts Claude Code here: the account's own folder (shared with the app's runs), the project's.
    routes.add('getClaudeLaunch', { response: claudeLaunchPlaceSchema }, ({ path, ctx }) => {
      const principal = signedIn(ctx);
      return claudeLaunchPlace(
        env(ctx),
        actorOf(principal),
        path.projectId,
        visibleTo(ctx),
        enginesRoot(services),
        async () => (await openForCode(ctx.db, services, principal, path.projectId, 'read')).dir,
      );
    });
    // Claude Code on this machine: `claude --version`, asked again now (Settings › Claude Code accounts).
    routes.add('getClaudeCode', { response: claudeCodeInstallSchema }, ({ ctx }) => {
      signedIn(ctx);
      return claudeCodeInstall(services, true);
    });
    // Signing a subscription in or out from the page: a terminal on this machine that runs only Claude Code's own
    // `auth login` / `auth logout` in the account's folder (./claude-terminal.ts). Never replayed, limited like writes.
    routes.add(
      'openClaudeSignInTerminal',
      {
        body: openClaudeSignInTerminalRequestSchema,
        response: codeTerminalSchema,
        idempotent: false,
        rateLimit: writeLimit,
      },
      ({ path, body, ctx }) => openSignInTerminal(services, env(ctx), actorOf(signedIn(ctx)), path.accountId, body),
    );
    routes.add('closeClaudeSignInTerminal', { response: codeTerminalSchema }, ({ path, ctx }) => {
      const actor = actorOf(signedIn(ctx));
      if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
      return closeSignInTerminal(services, actor, path.accountId, path.terminalId);
    });
    // The sign-in proxy (2026-11-24): the link and stage the terminal shows, read on this machine, and the code
    // pasted in the card typed into Claude Code here. The code is never logged, stored or replayed (no Idempotency-Key).
    routes.add('getClaudeSignInProgress', { response: claudeSignInProgressSchema }, ({ path, ctx }) => {
      const actor = actorOf(signedIn(ctx));
      if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
      return Promise.resolve(signInProgress(services, actor, path.accountId, path.terminalId));
    });
    routes.add(
      'sendClaudeSignInCode',
      {
        body: sendClaudeSignInCodeRequestSchema,
        response: claudeSignInProgressSchema,
        idempotent: false,
        rateLimit: writeLimit,
      },
      ({ path, body, ctx }) => {
        const actor = actorOf(signedIn(ctx));
        if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
        return sendSignInCode(services, actor, path.accountId, path.terminalId, body);
      },
    );
    // The person's app default Claude account (A4e.5): what a project with none of its own runs as, only when set.
    routes.add('getClaudeDefault', { response: claudeDefaultAccountSchema }, ({ ctx }) =>
      claude.getDefault(env(ctx), actorOf(signedIn(ctx))),
    );
    routes.add(
      'setClaudeDefault',
      { body: setClaudeAccountRequestSchema, response: claudeDefaultAccountSchema, rateLimit: writeLimit },
      ({ body, ctx }) => claude.setDefault(env(ctx), actorOf(signedIn(ctx)), body.accountId),
    );
    // The person's own Anthropic key, when it is their Claude Code account in this project (its own, or the app default
    // they set; A4h.5, the contract's one outward exception): never replayed from an Idempotency-Key store, limited
    // like the writes, and never logged (the reply body is not a log field; the access log carries the path only).
    routes.add(
      'openClaudeKey',
      { response: claudeLaunchKeySchema, idempotent: false, rateLimit: writeLimit },
      ({ path, ctx }) => openLaunchKey(env(ctx), actorOf(signedIn(ctx)), path.projectId, visibleTo(ctx)),
    );
    // Whether one of the person's Claude accounts is signed in on this machine: `claude` answers, nothing is read.
    routes.add('getClaudeSignIn', { response: claudeSignInStateSchema }, ({ path, ctx }) =>
      claudeSignInState(env(ctx), actorOf(signedIn(ctx)), path.accountId, {
        // The `claude` this machine's sessions run (CLAUDE_CODE_BINARY): the one whose sign-in matters here.
        binary: services.config.CLAUDE_CODE_BINARY,
        root: enginesRoot(services),
      }),
    );
    routes.add('getClaudeRollover', { response: claudeRolloverStatusSchema }, ({ ctx }) => {
      signedIn(ctx);
      return Promise.resolve(claude.rolloverStatus());
    });
  },
});
