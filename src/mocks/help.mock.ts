/**
 * Stub data for help (GET /v1/help/articles, GET /v1/help/articles/:id, POST /v1/feedback, GET /v1/changelog,
 * GET/PATCH /v1/settings/whats-new). ALL help mock data lives here. It plays a CMS: a few sample articles in the same
 * shape as the help/*.md files (the app reads those files itself unless config/help.ts › HELP_SOURCE says `remote`),
 * feedback receipts, release notes, and an account that has recorded nothing about What's new yet. `empty`: a CMS
 * with nothing in it yet.
 */
import type {
  Changelog,
  FeedbackReceipt,
  HelpArticleDocument,
  HelpIndex,
  WhatsNewSettings,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const GETTING_STARTED: HelpArticleDocument = {
  id: 'cms-getting-started',
  title: 'Getting started with {appName}',
  summary: 'The three things to try first.',
  category: 'basics',
  keywords: ['welcome', 'first steps', 'tour'],
  features: [],
  related: ['cms-send-feedback'],
  updated: '2026-10-01',
  order: 1,
  body: 'Start a conversation, open **Settings** to make the app yours, and press **?** on any page when you get stuck.',
};

const SEND_FEEDBACK: HelpArticleDocument = {
  id: 'cms-send-feedback',
  title: 'Tell us what you think',
  summary: 'Report a problem or share an idea from inside the app.',
  category: 'basics',
  keywords: ['feedback', 'bug', 'idea'],
  features: [],
  related: [],
  updated: '2026-10-01',
  order: 2,
  body: 'Open **Help**, then **Send feedback**. You can attach a screenshot, and see exactly what diagnostics are sent before you send them.',
};

/** The CMS's articles (bodies included). */
export const HELP_ARTICLES: readonly HelpArticleDocument[] = [GETTING_STARTED, SEND_FEEDBACK];

const meta = ({ body: _body, ...rest }: HelpArticleDocument) => rest;

export const helpIndexMock = {
  populated: { articles: HELP_ARTICLES.map(meta) },
  empty: { articles: [] },
  error: apiError('unavailable', 'Help service unavailable.', 'mock-req-list-help-articles', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<HelpIndex>;

/** One article: `populated` answers the asked-for id from `articles` (the first for an unknown one in `?mock=` tests). */
export const helpArticleMock: MockVariants<HelpArticleDocument> & {
  readonly articles: readonly HelpArticleDocument[];
} = {
  populated: GETTING_STARTED,
  empty: GETTING_STARTED,
  error: apiError('not_found', 'No such article.', 'mock-req-get-help-article', false),
  loading: { delayMs: 1_600 },
  articles: HELP_ARTICLES,
};

export const sendFeedbackMutation = {
  success: { id: 'feedback-001', receivedAt: new Date(MOCK_EPOCH_MS).toISOString() },
  error: apiError('validation', 'The feedback was rejected.', 'mock-req-send-feedback', false),
} satisfies MockMutationVariants<FeedbackReceipt>;

export const changelogMock = {
  populated: {
    releases: [
      {
        version: '0.2.0',
        date: '2026-10-16',
        sections: [
          {
            title: 'New features',
            items: ['Pick a theme in Settings › Appearance.', 'Help, feedback and release notes are one click away.'],
          },
          { title: 'Fixes and improvements', items: ['Text can be made larger for the whole app.'] },
        ],
        image: null,
      },
      {
        version: '0.1.0',
        date: '2026-10-01',
        sections: [{ title: 'New features', items: ['The first version.'] }],
        image: null,
      },
    ],
  },
  empty: { releases: [] },
  error: apiError('unavailable', 'Release notes unavailable.', 'mock-req-get-changelog', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<Changelog>;

/**
 * The person's What's new in their account: nothing recorded (both variants), so the app takes the device's state up
 * on its first read, as an account does on its first start after phase 6 (src/app/help/whats-new-account.ts). The
 * mock forgets what it is sent with every load; the device's copy carries it over.
 */
const NOTHING_RECORDED: WhatsNewSettings = { seenVersion: null, autoOpenedVersion: null };

export const whatsNewSettingsMock = {
  populated: NOTHING_RECORDED,
  empty: NOTHING_RECORDED,
  error: apiError('unavailable', 'Settings service unavailable.', 'mock-req-get-whats-new-settings', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<WhatsNewSettings>;

export const updateWhatsNewSettingsMutation = {
  success: { seenVersion: '0.2.0', autoOpenedVersion: '0.2.0' },
  error: apiError('validation', 'A version was rejected.', 'mock-req-update-whats-new-settings', false),
} satisfies MockMutationVariants<WhatsNewSettings>;

export function createHelpMocks() {
  return {
    listHelpArticles: helpIndexMock,
    getHelpArticle: helpArticleMock,
    sendFeedback: sendFeedbackMutation,
    getChangelog: changelogMock,
    getWhatsNewSettings: whatsNewSettingsMock,
    updateWhatsNewSettings: updateWhatsNewSettingsMutation,
    // @gen:mock-variants
  };
}
