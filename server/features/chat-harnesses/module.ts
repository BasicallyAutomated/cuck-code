/**
 * The chat harnesses (src/api/contract/chat-harnesses.ts; 2026-11-29): the one list every harness menu reads, the
 * generic terminal sign-in, and the coding apps a project imports from. No table of its own: a chat's harness is the
 * sessions module's (`agent_sessions.harness`), an import's result the imports module's.
 *
 *   ./registry.ts   the contract a harness registers through (OpenCode below; Codex from its lane)
 *   ./list.ts       `listChatHarnesses`
 *   ./sign-in.ts    the generic sign-in endpoints: Claude Code's terminal, or a runtime's `signInTerminal`
 *   ./opencode/     OpenCode: its runtime (accounts, models, the turn) and its import source
 *   ./codex/        Codex: its runtime (accounts, models, the turn), its terminal sign-in and its import source
 *
 * Removing it: delete this folder, its line in ../index.ts, and the registry reads in ../sessions and ../imports.
 */
import {
  chatHarnessListSchema,
  chatHarnessSignInStateSchema,
  harnessImportSourceListSchema,
  importHarnessChatsRequestSchema,
  importHarnessChatsResultSchema,
  openChatHarnessSignInTerminalRequestSchema,
  sendChatHarnessSignInCodeRequestSchema,
} from '../../../src/api/worker/http/chat-harnesses.ts';
import { claudeSignInProgressSchema } from '../../../src/api/worker/http/accounts.ts';
import { codeTerminalSchema } from '../../../src/api/worker/http/code.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { defineModule } from '../../core/module.ts';
import { importHarnessChats } from './import-chats.ts';
import { listHarnessImportSources } from './imports.ts';
import { askerOf, listChatHarnesses } from './list.ts';
import { CODEX_RUNTIME } from './codex/harness.ts';
import { CODEX_IMPORT } from './codex/import.ts';
import { OPENCODE_IMPORT } from './opencode/import.ts';
import { OPENCODE_RUNTIME } from './opencode/runtime.ts';
import { registerChatHarness, registerHarnessImport } from './registry.ts';
import { externalHarnessOf, signInProviderFor } from './sign-in.ts';

registerChatHarness(OPENCODE_RUNTIME);
registerHarnessImport(OPENCODE_IMPORT);
registerChatHarness(CODEX_RUNTIME);
registerHarnessImport(CODEX_IMPORT);

/** Sign-in terminals are guessable-input surfaces: limited per person, like the accounts' own writes. */
const writeLimit = { bucket: 'chat-harnesses.sign-in', limit: 200, windowSeconds: 3600 } as const;

export const chatHarnessesModule = defineModule({
  id: 'chat-harnesses',
  routes(routes, services) {
    routes.add('listChatHarnesses', { db: 'system', response: chatHarnessListSchema }, async ({ ctx }) =>
      listChatHarnesses(services, signedIn(ctx), AbortSignal.timeout(30_000)),
    );
    routes.add(
      'getChatHarnessSignIn',
      { db: 'system', response: chatHarnessSignInStateSchema },
      async ({ path, ctx }) => {
        const asker = askerOf(services, signedIn(ctx));
        const harness = externalHarnessOf(path.harnessId);
        if (!isUuid(path.accountId)) throw notFound('That account');
        return signInProviderFor(harness).state(asker, path.accountId);
      },
    );
    routes.add(
      'openChatHarnessSignInTerminal',
      {
        db: 'system',
        body: openChatHarnessSignInTerminalRequestSchema,
        response: codeTerminalSchema,
        idempotent: false,
        rateLimit: writeLimit,
      },
      async ({ path, body, ctx }) => {
        const asker = askerOf(services, signedIn(ctx));
        const harness = externalHarnessOf(path.harnessId);
        if (!isUuid(path.accountId)) throw notFound('That account');
        return signInProviderFor(harness).open(asker, path.accountId, body);
      },
    );
    routes.add(
      'getChatHarnessSignInProgress',
      { db: 'system', response: claudeSignInProgressSchema },
      async ({ path, ctx }) => {
        const asker = askerOf(services, signedIn(ctx));
        const harness = externalHarnessOf(path.harnessId);
        if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
        return signInProviderFor(harness).progress(asker, path.accountId, path.terminalId);
      },
    );
    routes.add(
      'sendChatHarnessSignInCode',
      {
        db: 'system',
        body: sendChatHarnessSignInCodeRequestSchema,
        response: claudeSignInProgressSchema,
        idempotent: false,
        rateLimit: writeLimit,
      },
      async ({ path, body, ctx }) => {
        const asker = askerOf(services, signedIn(ctx));
        const harness = externalHarnessOf(path.harnessId);
        if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
        return signInProviderFor(harness).sendCode(asker, path.accountId, path.terminalId, body);
      },
    );
    routes.add(
      'closeChatHarnessSignInTerminal',
      { db: 'system', response: codeTerminalSchema },
      async ({ path, ctx }) => {
        const asker = askerOf(services, signedIn(ctx));
        const harness = externalHarnessOf(path.harnessId);
        if (!isUuid(path.accountId) || !isUuid(path.terminalId)) throw notFound('The terminal');
        return signInProviderFor(harness).close(asker, path.accountId, path.terminalId);
      },
    );
    routes.add(
      'listHarnessImportSources',
      { db: 'system', response: harnessImportSourceListSchema },
      async ({ ctx }) => {
        signedIn(ctx);
        return listHarnessImportSources(services);
      },
    );
    routes.add(
      'importHarnessChats',
      { db: 'system', body: importHarnessChatsRequestSchema, response: importHarnessChatsResultSchema },
      ({ body, ctx }) => importHarnessChats(services, signedIn(ctx), body),
    );
  },
});
