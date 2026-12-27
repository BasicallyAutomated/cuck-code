/** Help articles, feedback, release notes and What's new read in the account over HTTP (capability group `help`). */
import * as z from 'zod';
import type { FeedbackCategory, helpApi } from '../../contract/index.ts';
import { exactPartial, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const isoDate = z.iso.date();
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
const CATEGORIES = ['bug', 'idea', 'praise', 'other'] as const satisfies readonly FeedbackCategory[];

const metaShape = {
  id: slug,
  title: z.string().min(1),
  summary: z.string(),
  category: z.string().min(1),
  keywords: z.array(z.string()).readonly(),
  features: z.array(z.string()).readonly(),
  related: z.array(slug).readonly(),
  updated: isoDate.nullable(),
  order: z.number(),
};

export const helpArticleMetaSchema = z.object(metaShape).readonly();

export const helpIndexSchema = z.object({ articles: z.array(helpArticleMetaSchema).readonly() }).readonly();

export const helpArticleDocumentSchema = z.object({ ...metaShape, body: z.string() }).readonly();

export const feedbackErrorSchema = z
  .object({ name: z.string(), message: z.string(), source: z.string(), at: timestamp })
  .readonly();

export const feedbackDiagnosticsSchema = z
  .object({
    appVersion: z.string(),
    platform: z.string(),
    os: z.string(),
    locale: z.string(),
    route: z.string().nullable(),
    recentErrors: z.array(feedbackErrorSchema).max(20).readonly(),
  })
  .readonly();

export const feedbackRequestSchema = z
  .object({
    category: z.enum(CATEGORIES),
    message: z.string().min(1).max(5000),
    attachmentIds: z.array(id).max(5).readonly(),
    diagnostics: feedbackDiagnosticsSchema.nullable(),
  })
  .readonly();

export const feedbackReceiptSchema = z.object({ id, receivedAt: timestamp }).readonly();

export const changelogReleaseNotesSchema = z
  .object({
    version,
    date: isoDate,
    sections: z.array(z.object({ title: z.string(), items: z.array(z.string()).readonly() }).readonly()).readonly(),
    image: z
      .object({ url: z.url({ protocol: /^https$/ }), alt: z.string() })
      .readonly()
      .nullable(),
  })
  .readonly();

export const changelogSchema = z.object({ releases: z.array(changelogReleaseNotesSchema).readonly() }).readonly();

/** A version kept in a person's settings (bounded: it is stored). */
const keptVersion = version.max(64);

export const whatsNewSettingsSchema = z
  .object({ seenVersion: keptVersion.nullable(), autoOpenedVersion: keptVersion.nullable() })
  .readonly();

export const whatsNewSettingsPatchSchema = z
  .object(exactPartial({ seenVersion: keptVersion, autoOpenedVersion: keptVersion }))
  .readonly();

// @gen:schemas

export const helpHttp = {
  listHelpArticles: helpIndexSchema,
  getHelpArticle: helpArticleDocumentSchema,
  sendFeedback: feedbackReceiptSchema,
  getChangelog: changelogSchema,
  getWhatsNewSettings: whatsNewSettingsSchema,
  updateWhatsNewSettings: whatsNewSettingsSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof helpApi>;
