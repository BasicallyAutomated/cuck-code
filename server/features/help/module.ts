/**
 * The help module (src/api/contract/help.ts; docs/recipes/write-help-articles-and-changelog.md): the help articles, the
 * release notes and the feedback inbox, for a team that serves them from the backend (`HELP_SOURCE` in config/help.ts
 * set to `remote`); the app falls back to its bundled files when this cannot answer.
 *
 *  - Articles are markdown files in a folder (default: help/ in the repository; `HELP_CONTENT_DIR` points elsewhere),
 *    with `help/<locale>/` folders for translations; release notes are a CHANGELOG.md (`HELP_CHANGELOG_FILE`). Both are
 *    parsed with the app's own functions (./content.ts), cached by modification time, so editing a file is publishing.
 *  - Feedback is stored (`feedback`, ./migrations): the message, its category, the screenshots' ids and the diagnostics
 *    the person chose to send. The inbox is that table (the contract has no endpoint to read it back); it goes with the
 *    account, and sending is limited to twenty an hour per person.
 *
 * Not built: forwarding feedback anywhere (a mail or ticket job is one `enqueue` in `sendFeedback`), search (the app
 * searches the index it fetched), translations of the release notes (one CHANGELOG for every locale), a release's picture
 * unless the notes link an https one.
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import type { Changelog, HelpArticleDocument, HelpArticleMeta, HelpIndex } from '../../../src/api/contract/index.ts';
import {
  changelogSchema,
  feedbackReceiptSchema,
  feedbackRequestSchema,
  helpArticleDocumentSchema,
  helpIndexSchema,
} from '../../../src/api/worker/http/help.ts';
import { notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { systemFor } from '../../core/db/portable.ts';
import { consume } from '../../core/http/rate-limit.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import type { HelpArticleFields } from '../../../src/lib/help-content.ts';
import { LOCALE, articlesFor, releases } from './content.ts';
import { helpDb } from './repo.ts';

const localeQuery = z.object({ locale: z.string().regex(LOCALE, 'a BCP-47 language tag such as `en` or `pt-BR`') });

const metaOf = (article: HelpArticleFields): HelpArticleMeta => ({
  id: article.id,
  title: article.title,
  summary: article.summary,
  category: article.category,
  keywords: article.keywords,
  features: article.features,
  related: article.related,
  updated: article.updated,
  order: article.order,
});

/** Feedback is limited per person (counted after sign-in, so an office behind one address is not one person): a form is not a place to flood. */
const feedbackLimit = { bucket: 'help.feedback', limit: 20, windowSeconds: 3600 } as const;

export const helpModule = defineModule({
  id: 'help',
  migrations: new URL('./migrations/', import.meta.url),

  routes(routes, services) {
    routes.add('listHelpArticles', { query: localeQuery, response: helpIndexSchema }, async ({ query, ctx }) => {
      signedIn(ctx);
      const articles = await articlesFor(services.config, query.locale);
      return { articles: articles.map(metaOf) } satisfies HelpIndex;
    });

    routes.add(
      'getHelpArticle',
      { query: localeQuery, response: helpArticleDocumentSchema },
      async ({ path, query, ctx }) => {
        signedIn(ctx);
        const article = (await articlesFor(services.config, query.locale)).find((entry) => entry.id === path.articleId);
        if (article === undefined) throw notFound('The article');
        return { ...metaOf(article), body: article.body } satisfies HelpArticleDocument;
      },
    );

    routes.add('getChangelog', { query: localeQuery, response: changelogSchema }, async ({ ctx }) => {
      signedIn(ctx);
      return {
        releases: (await releases(services.config)).map((release) => ({
          version: release.version,
          date: release.date,
          sections: release.sections,
          // The notes point at a picture by path inside the app; only an https picture can be served from here.
          image:
            release.image?.src.startsWith('https://') === true
              ? { url: release.image.src, alt: release.image.alt }
              : null,
        })),
      } satisfies Changelog;
    });

    routes.add(
      'sendFeedback',
      { body: feedbackRequestSchema, response: feedbackReceiptSchema },
      async ({ body, ctx }) => {
        const principal = signedIn(ctx);
        await consume(systemFor(services.db, ctx.db), feedbackLimit, principal.userId, services.now());
        const db = helpDb(ctx.db);
        const ids = [...new Set(body.attachmentIds)];
        if (ids.some((id) => !isUuid(id))) throw notFound('The attachment');
        if (ids.length > 0) {
          // Screenshots must be uploads the person can see: their organisation's (row-level security says so too on
          // The old hosted database; on SQLite the condition is all there is).
          const orgId = principal.org?.id;
          if (orgId === undefined) throw notFound('The attachment');
          const seen = await db
            .selectFrom('attachments')
            .select((eb) => eb.fn.countAll<number | string>().as('n'))
            .where('id', 'in', ids)
            .where('org_id', '=', orgId)
            .executeTakeFirstOrThrow();
          if (Number(seen.n) !== ids.length) throw notFound('The attachment');
        }
        if (body.message.trim() === '') throw validation('The message is empty.');
        const now = services.now();
        const row = await db
          .insertInto('feedback')
          .values({
            id: randomUUID(),
            user_id: principal.userId,
            org_id: principal.org?.id ?? null,
            category: body.category,
            message: body.message.trim(),
            attachment_ids: ids,
            diagnostics: body.diagnostics === null ? null : JSON.stringify(body.diagnostics),
            created_at: now,
          })
          .returning(['id', 'created_at'])
          .executeTakeFirstOrThrow();
        // The text is the person's: logged by size only.
        ctx.request.log.info(
          { feedbackId: row.id, category: body.category, bytes: body.message.length },
          'feedback received',
        );
        return { id: row.id, receivedAt: row.created_at.toISOString() };
      },
    );
  },
});
