/**
 * The previews tools' host side (A2c.1, A2c.3, A2c.6): a `PreviewAccess` (packages/agent-runtime/src/tools/previews)
 * over this module's services, for ONE person. Every call runs as that person in their own tenant scope, through the
 * same services the contract routes use, so a share, a storage limit, the "works as a page" check or session
 * ownership refuses the agent exactly as it refuses them. A refusal comes back as its reason, never as a throw.
 *
 * Every call runs on the SYSTEM handle, as the module's routes do (`db: 'system'`, ./module.ts), never inside a
 * transaction: SQLite has one connection, and a transaction around a tool call held it while the services read the
 * app's own handle, which waited for it forever (2026-11-25: `publish_build` froze the whole engine). A publish
 * writes its rows in one short transaction of its own; a wake can take a minute, which no transaction may hold.
 */
import type { PageSummary, PreviewAccess, PreviewAnswer } from '@cuckcode/agent-runtime/tools';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { choicesPath } from './choice-text.ts';
import type { ChoiceService } from './choices.ts';
import type { PreviewService } from './service.ts';

function refusal(error: unknown): {
  readonly ok: false;
  readonly reason: 'refused' | 'gap' | 'invalid' | 'failed';
  readonly message: string;
} {
  if (error instanceof HttpError) {
    const reason =
      error.code === 'not_found'
        ? 'gap'
        : error.code === 'validation'
          ? 'invalid'
          : error.code === 'server' || error.code === 'unavailable' || error.code === 'network'
            ? 'failed'
            : 'refused';
    return { ok: false, reason, message: error.message };
  }
  return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
}

const summary = (page: Awaited<ReturnType<PreviewService['pagesOf']>>[number]): PageSummary => ({
  pageId: page.id,
  name: page.name,
  currentVersion: page.currentVersion,
  share: page.share.mode,
  versions: page.versions.map((v) => ({
    version: v.version,
    createdAt: v.createdAt,
    bytes: v.bytes,
    files: v.files,
    note: v.note,
  })),
});

export function previewAccessFor(
  app: AppServices,
  principal: Principal,
  previews: PreviewService,
  choices: ChoiceService,
): PreviewAccess {
  const answer = async <T>(work: (db: Kysely<CoreTables>) => Promise<T>): Promise<PreviewAnswer<T>> => {
    try {
      return { ok: true, value: await work(app.db) };
    } catch (error) {
      return refusal(error);
    }
  };
  return {
    // A project with no live preview but a dev script has it set up first (backlog preview-dev-server-gap).
    openPreview: (projectId) =>
      answer(async (db) => {
        const setUp = await previews.setUpDevServer(db, principal, projectId);
        const opened = await previews.openLive(db, principal, projectId).catch((error: unknown) => {
          if (setUp === null || !(error instanceof HttpError)) throw error;
          // The agent learns what was set up, so it can fix the port or the command rather than guess.
          throw new HttpError(
            error.code,
            `${error.message} It was set up from ${setUp.source}: \`${setUp.command.join(' ')}\` on port ${String(setUp.port)} (change either in the Previews panel).`,
            { retryable: error.retryable },
          );
        });
        return setUp === null
          ? opened
          : {
              ...opened,
              setUp: { folder: setUp.folder, command: setUp.command.join(' '), port: setUp.port },
            };
      }),
    publishBuild: (projectId, input) =>
      answer(async (db) => summary(await previews.publish(db, principal, projectId, input))),
    controlLive: (projectId, action) =>
      answer(async (db) => {
        const live = action === 'stop' ? await previews.stopLive(db, principal, projectId) : await previews.restartLive(db, principal, projectId);
        return { state: live.state, port: live.port };
      }),
    listBuilds: (projectId) =>
      answer(async (db) => (await previews.pagesOf(projectId, db)).map((page) => summary(page))),
    proposeChoices: (projectId, sessionId, input) =>
      answer(async (db) => {
        const set = await choices.propose(db, principal, {
          projectId,
          sessionId,
          question: input.question,
          options: input.options.map((title, index) => ({
            title,
            description: (input.details[index] ?? '') === '' ? null : (input.details[index] ?? null),
            pageId: (input.pageIds[index] ?? '') === '' ? null : (input.pageIds[index] ?? null),
          })),
        });
        return { choiceId: set.id, link: choicesPath(set.id) };
      }),
  };
}
