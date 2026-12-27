/** Settings over HTTP. */
import * as z from 'zod';
import type { settingsApi } from '../../contract/index.ts';
import { exactPartial, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const sections = {
  general: { sendOnEnter: z.boolean(), showTimestamps: z.boolean(), compactMessages: z.boolean() },
  notifications: { desktop: z.boolean(), sound: z.boolean() },
  dataPrivacy: { saveHistory: z.boolean(), shareUsageData: z.boolean() },
  region: { timeZone: z.string().max(64) },
};

export const settingsSchema = z
  .object({
    general: z.object(sections.general).readonly(),
    notifications: z.object(sections.notifications).readonly(),
    dataPrivacy: z.object(sections.dataPrivacy).readonly(),
    region: z.object(sections.region).readonly(),
    updatedAt: timestamp,
  })
  .readonly();

export const settingsPatchSchema = z
  .object({
    general: z.object(exactPartial(sections.general)).readonly().exactOptional(),
    notifications: z.object(exactPartial(sections.notifications)).readonly().exactOptional(),
    dataPrivacy: z.object(exactPartial(sections.dataPrivacy)).readonly().exactOptional(),
    region: z.object(exactPartial(sections.region)).readonly().exactOptional(),
  })
  .readonly();

export const settingsHttp = {
  getSettings: settingsSchema,
  updateSettings: settingsSchema,
} satisfies HttpRoutesFor<typeof settingsApi>;
