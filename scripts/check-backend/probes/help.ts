/**
 * Probes for help, feedback and release notes (capability group `help`): every read takes the app's locale, and
 * `--writes` sends one feedback a support inbox can recognise and drop, and an empty What's new PATCH (it changes
 * nothing).
 */
import type { Probes } from './types.ts';

const LOCALE = { locale: 'en' } as const;

export const helpProbes: Probes = {
  listHelpArticles: { query: () => LOCALE },
  getHelpArticle: { query: () => LOCALE },
  getChangelog: { query: () => LOCALE },
  updateWhatsNewSettings: { write: { body: () => ({}) } },
  sendFeedback: {
    write: {
      body: () => ({
        category: 'other',
        message: 'check:backend conformance probe: please ignore.',
        attachmentIds: [],
        diagnostics: null,
      }),
    },
  },
};
