/** The person's look-and-feel choices over HTTP (capability `personalize.sync`). */
import * as z from 'zod';
import type { displayPreferencesApi } from '../../contract/index.ts';
import { exactPartial, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const choices = {
  theme: z.string().min(1).max(40),
  motion: z.enum(['system', 'reduce', 'full']),
  contrast: z.enum(['system', 'more', 'standard']),
  textSize: z.string().min(1).max(40),
  font: z.enum(['brand', 'reading']),
  underlineLinks: z.boolean(),
  focusEmphasis: z.boolean(),
  namingStyle: z.enum(['default', 'cuck', 'standard']),
};

export const displayPreferencesSchema = z.object({ ...choices, updatedAt: timestamp.nullable() }).readonly();

export const displayPreferencesPatchSchema = z.object(exactPartial(choices)).readonly();

// @gen:schemas

export const displayPreferencesHttp = {
  getDisplayPreferences: displayPreferencesSchema,
  updateDisplayPreferences: displayPreferencesSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof displayPreferencesApi>;
