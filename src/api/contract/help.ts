/**
 * Help and feedback (capability group `help`; src/app/help, docs/recipes/write-help-articles-and-changelog.md).
 *
 *  - Help articles: the app ships them as markdown files (help/*.md) and reads those by default. A team with a CMS
 *    sets `HELP_SOURCE.articles = 'remote'` (config/help.ts) and serves them here: the index (every article's
 *    metadata, no bodies) and one article with its markdown body. The local files stay the fallback when the
 *    server cannot answer, so help never disappears with the network.
 *  - Feedback: what a person sends from "Send feedback", with the diagnostics they saw and chose to include.
 *  - Release notes: CHANGELOG.md by default; `HELP_SOURCE.changelog = 'remote'` reads them from the server instead
 *    (the same fallback rule).
 *  - What's new, read and unread, in the signed-in person's own account (accounts phase 6), so it follows them from
 *    device to device; a build without people keeps it on the device and never calls these.
 *
 * Text in answers (titles, summaries, bodies, release notes) is content, shown as-is in the person's language: the
 * server picks it from `locale`.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** An article's metadata (the front matter of a help/*.md file). */
export interface HelpArticleMeta {
  /** The slug (`change-the-theme`): lower-case letters, digits and hyphens. */
  readonly id: string;
  readonly title: string;
  /** One sentence on what it answers. */
  readonly summary: string;
  /** A category id the app knows (config/help.ts › HELP_CATEGORIES); others are listed under "More". */
  readonly category: string;
  /** Extra search words. */
  readonly keywords: readonly string[];
  /** Feature ids (config/features.ts) the article is about: the "?" on their pages opens it. */
  readonly features: readonly string[];
  /** Ids of articles to suggest after this one. */
  readonly related: readonly string[];
  /** Last edited (YYYY-MM-DD), or null. */
  readonly updated: string | null;
  /** Sort key inside its category, lower first. */
  readonly order: number;
}

/** One article with its body. */
export interface HelpArticleDocument extends HelpArticleMeta {
  /** Markdown (GitHub-flavoured, rendered by the app's markdown pipeline: no raw HTML). */
  readonly body: string;
}

export interface HelpIndexQuery {
  /** BCP-47 tag of the app's language. */
  readonly locale: string;
}

export interface HelpIndex {
  readonly articles: readonly HelpArticleMeta[];
}

export type FeedbackCategory = 'bug' | 'idea' | 'praise' | 'other';

/** One recent error, as the crash hook scrubbed it (no stack, no personal data). */
export interface FeedbackError {
  readonly name: string;
  readonly message: string;
  /** Where it was caught (`window`, `render`, `worker`…). */
  readonly source: string;
  readonly at: IsoTimestamp;
}

/** What "Include diagnostics" adds — exactly what the form showed. */
export interface FeedbackDiagnostics {
  /** The app's version (`x.y.z`). */
  readonly appVersion: string;
  /** `web` or `tauri`. */
  readonly platform: string;
  /** `windows`, `macos`, `linux`, `android`, `ios` or `unknown`. */
  readonly os: string;
  readonly locale: string;
  /** The page's route id (never its URL), or null. */
  readonly route: string | null;
  readonly recentErrors: readonly FeedbackError[];
}

export interface FeedbackRequest {
  readonly category: FeedbackCategory;
  /** What the person wrote (1–5000 characters). */
  readonly message: string;
  /** Screenshots, uploaded first (`ApiClient.upload`). */
  readonly attachmentIds: readonly Id[];
  /** Null unless the person chose to include diagnostics. */
  readonly diagnostics: FeedbackDiagnostics | null;
}

export interface FeedbackReceipt {
  readonly id: Id;
  readonly receivedAt: IsoTimestamp;
}

export interface ChangelogQuery {
  readonly locale: string;
}

/** One release's notes. */
export interface ChangelogReleaseNotes {
  /** `x.y.z`. */
  readonly version: string;
  /** YYYY-MM-DD. */
  readonly date: string;
  readonly sections: readonly { readonly title: string; readonly items: readonly string[] }[];
  /** A picture of what is new: an `https:` URL (loaded through the media proxy), or null. */
  readonly image: { readonly url: string; readonly alt: string } | null;
}

export interface Changelog {
  /** Newest first. */
  readonly releases: readonly ChangelogReleaseNotes[];
}

/**
 * What's new, read and unread, kept with the signed-in person's account (src/app/help/whats-new-account.ts): a
 * release's notes open by themselves once for each person, on whichever device they use first. Always their own: the
 * address names nobody, so nobody reads or changes another person's.
 */
export interface WhatsNewSettings {
  /** The newest release whose notes they have read (`x.y.z`); null: nothing recorded yet. */
  readonly seenVersion: string | null;
  /** The app version What's new last opened for by itself; null: never. */
  readonly autoOpenedVersion: string | null;
}

/** PATCH body: either field. The engine keeps the newer of what it holds and what is sent (never moves backwards). */
export interface WhatsNewSettingsPatch {
  readonly seenVersion?: string;
  readonly autoOpenedVersion?: string;
}

// @gen:types

export const helpApi = defineApi({
  endpoints: {
    listHelpArticles: endpoint.get('/v1/help/articles').query<HelpIndexQuery>().returns<HelpIndex>(),
    getHelpArticle: endpoint.get('/v1/help/articles/:articleId').query<HelpIndexQuery>().returns<HelpArticleDocument>(),
    sendFeedback: endpoint.post('/v1/feedback').body<FeedbackRequest>().returns<FeedbackReceipt>(),
    getChangelog: endpoint.get('/v1/changelog').query<ChangelogQuery>().returns<Changelog>(),
    getWhatsNewSettings: endpoint.get('/v1/settings/whats-new').returns<WhatsNewSettings>(),
    /** Answers the whole record after the change. */
    updateWhatsNewSettings: endpoint
      .patch('/v1/settings/whats-new')
      .body<WhatsNewSettingsPatch>()
      .returns<WhatsNewSettings>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** Every article's metadata (a CMS behind the contract; the app falls back to its own files). */
    listHelpArticles: (query: HelpIndexQuery, options?: RequestOptions) =>
      request('listHelpArticles', { query }, options),
    /** One article with its markdown body. */
    getHelpArticle: (articleId: string, query: HelpIndexQuery, options?: RequestOptions) =>
      request('getHelpArticle', { path: { articleId }, query }, options),
    /** Sends feedback (its screenshots uploaded first). */
    sendFeedback: (feedback: FeedbackRequest, options?: RequestOptions) =>
      request('sendFeedback', { body: feedback }, options),
    /** The release notes, newest first. */
    getChangelog: (query: ChangelogQuery, options?: RequestOptions) => request('getChangelog', { query }, options),
    /** What's new, read and unread, in the signed-in person's account. */
    getWhatsNewSettings: (options?: RequestOptions) => request('getWhatsNewSettings', {}, options),
    /** Records a release read or What's new opened by itself (the newer version of each field is kept). */
    updateWhatsNewSettings: (patch: WhatsNewSettingsPatch, options?: RequestOptions) =>
      request('updateWhatsNewSettings', { body: patch }, options),
    // @gen:client
  }),
});
