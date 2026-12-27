/**
 * The settings module: the person's server-side settings (GET/PATCH /v1/settings; src/api/contract/settings.ts) and
 * their display preferences (GET/PATCH /v1/settings/display; capability `personalize.sync`,
 * src/api/contract/display-preferences.ts). Both are the person's own, in every organisation (row-level security:
 * `user_id = app_current_user()`), stored as what changed over the defaults, so a default changed here later reaches
 * everyone who never touched it.
 *
 * Personalization (GET/PATCH /v1/personalization; src/api/contract/agents.ts) lives in the same row: what the assistant
 * should know about the person and how to answer (both go into every assistant chat's instructions, ../chat/stream.ts)
 * and the account's memory switch (off: no chat reads or adds memories), plus the person's own rules for Auto mode's
 * reviewer (`reviewerRules`, at most REVIEWER_GUIDANCE_MAX characters; ../sessions/hosting.ts `reviewerFor` adds them
 * after the fixed rules of every review in their sessions) and how strict it is (`reviewerStrictness`: relaxed by
 * default, balanced, strict; ../sessions/review-context.ts reads it for every review).
 *
 * What's new, read and unread (GET/PATCH /v1/settings/whats-new; capability `help.whatsNew`, accounts phase 6;
 * src/api/contract/help.ts › WhatsNewSettings) lives in the same row too: the newest release whose notes the person
 * read and the version What's new last opened for by itself, so it opens once per person on whichever device they use
 * first (src/app/help/whats-new-account.ts). Each field only moves forwards: a PATCH keeps the newer version.
 *
 * Theme and zoom stay on the device (config/storage-keys.ts); the display preferences are the synced copy of the
 * personalisation (config/personalize.ts), and the newer side wins on the client.
 */
import type { Generated, Kysely } from 'kysely';
import { DEFAULT_PERSONALIZATION } from '../../../config/personalize.ts';
import { REVIEWER_STRICTNESS } from '../../../src/api/contract/index.ts';
import { isTimeZone } from '../../core/time-zone.ts';
import type {
  DisplayChoices,
  Personalization,
  ReviewerStrictness,
  PersonalizationPatch,
  DisplayPreferences,
  DisplayPreferencesPatch,
  Settings,
  SettingsPatch,
  WhatsNewSettings,
} from '../../../src/api/contract/index.ts';
import {
  displayPreferencesPatchSchema,
  displayPreferencesSchema,
} from '../../../src/api/worker/http/display-preferences.ts';
import { settingsPatchSchema, settingsSchema } from '../../../src/api/worker/http/settings.ts';
import { personalizationPatchSchema, personalizationSchema } from '../../../src/api/worker/http/agents.ts';
import { whatsNewSettingsPatchSchema, whatsNewSettingsSchema } from '../../../src/api/worker/http/help.ts';
import { newerVersion } from '../../../src/lib/help-content.ts';
import { validation } from '../../core/errors.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { REVIEWER_GUIDANCE_MAX } from '@cuckcode/agent-runtime';
import type { IdentityTables } from '../../core/db/identity.ts';

type SettingsSections = Omit<Settings, 'updatedAt'>;
type StoredSettings = { readonly [S in keyof SettingsSections]?: Partial<SettingsSections[S]> };

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SettingsTables = {
  user_settings: {
    user_id: string;
    settings: StoredSettings;
    settings_updated_at: Date | null;
    display: Partial<DisplayChoices>;
    display_updated_at: Date | null;
    personalization: Partial<Omit<Personalization, 'updatedAt'>>;
    personalization_updated_at: Date | null;
    /** What's new: only the versions ever recorded. */
    whats_new: Generated<Partial<WhatsNewSettings>>;
  };
};

type SettingsDb = Kysely<CoreTables & IdentityTables & SettingsTables>;
const settingsDb = (db: Kysely<CoreTables>): SettingsDb => db.$extendTables<IdentityTables & SettingsTables>();

/** What an account that never changed anything gets. */
export const DEFAULT_SETTINGS: SettingsSections = {
  general: { sendOnEnter: true, showTimestamps: false, compactMessages: false },
  notifications: { desktop: false, sound: false },
  dataPrivacy: { saveHistory: true, shareUsageData: false },
  // '' until the person's page sets it from the browser (src/app/time-zone-sync.ts).
  region: { timeZone: '' },
};

export const DEFAULT_DISPLAY: DisplayChoices = { ...DEFAULT_PERSONALIZATION };

const SECTIONS = Object.keys(DEFAULT_SETTINGS) as (keyof SettingsSections)[];

async function rowOf(db: SettingsDb, userId: string) {
  return db.selectFrom('user_settings').selectAll().where('user_id', '=', userId).executeTakeFirst();
}

/** The stored changes over the defaults; keys the contract does not know are dropped. */
function settingsView(stored: StoredSettings, updatedAt: Date): Settings {
  const pick = <S extends keyof SettingsSections>(section: S): SettingsSections[S] => {
    const defaults = DEFAULT_SETTINGS[section];
    const saved = (stored[section] ?? {}) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(defaults).map(([key, value]) => [key, typeof saved[key] === typeof value ? saved[key] : value]),
    ) as SettingsSections[S];
  };
  return {
    general: pick('general'),
    notifications: pick('notifications'),
    dataPrivacy: pick('dataPrivacy'),
    region: pick('region'),
    updatedAt: updatedAt.toISOString(),
  };
}

function displayView(stored: Partial<DisplayChoices>, updatedAt: Date | null): DisplayPreferences {
  return { ...DEFAULT_DISPLAY, ...stored, updatedAt: updatedAt === null ? null : updatedAt.toISOString() };
}

/**
 * The person's time zone (Settings › region; 2026-12-12: times in it, not UTC), or null when it was never set or
 * is not one this runtime knows.
 */
export async function personTimeZone(db: Kysely<CoreTables>, userId: string): Promise<string | null> {
  const row = await rowOf(settingsDb(db), userId).catch(() => undefined);
  const zone = row?.settings.region?.timeZone;
  return typeof zone === 'string' && isTimeZone(zone) ? zone : null;
}

/** What an account that never set anything gets: nothing about them, no style asked for, memory on. */
export const DEFAULT_PERSONALIZATION_CHOICES: Omit<Personalization, 'updatedAt'> = {
  aboutYou: '',
  responseStyle: '',
  useMemory: true,
  reviewerRules: '',
  reviewerStrictness: 'relaxed',
};

/** Longest "about you" or "response style" text (it goes into every reply's instructions). */
const PERSONALIZATION_MAX = 4000;

/** The person's personalization (the defaults until they change something), for the route and for chat replies. */
export async function personalizationFor(db: Kysely<CoreTables>, userId: string): Promise<Personalization> {
  const sdb = settingsDb(db);
  const row = await rowOf(sdb, userId);
  const stored = row?.personalization ?? {};
  const pick = <K extends keyof typeof DEFAULT_PERSONALIZATION_CHOICES>(key: K) =>
    typeof stored[key] === typeof DEFAULT_PERSONALIZATION_CHOICES[key]
      ? (stored[key] as (typeof DEFAULT_PERSONALIZATION_CHOICES)[K])
      : DEFAULT_PERSONALIZATION_CHOICES[key];
  let updatedAt = row?.personalization_updated_at ?? null;
  if (updatedAt === null) {
    const user = await sdb.selectFrom('users').select('created_at').where('id', '=', userId).executeTakeFirst();
    updatedAt = user?.created_at ?? new Date(0);
  }
  return {
    aboutYou: pick('aboutYou'),
    responseStyle: pick('responseStyle'),
    useMemory: pick('useMemory'),
    reviewerRules: pick('reviewerRules'),
    reviewerStrictness: REVIEWER_STRICTNESS.includes(stored.reviewerStrictness as ReviewerStrictness)
      ? (stored.reviewerStrictness as ReviewerStrictness)
      : DEFAULT_PERSONALIZATION_CHOICES.reviewerStrictness,
    updatedAt: updatedAt.toISOString(),
  };
}

/** How strict the person wants Auto mode's reviewer (relaxed when they never chose). */
export async function reviewerStrictnessFor(db: Kysely<CoreTables>, userId: string): Promise<ReviewerStrictness> {
  return (await personalizationFor(db, userId)).reviewerStrictness;
}

/** The person's own rules for Auto mode's reviewer, as the reviewer's guidance (none when they set none). */
export async function reviewerGuidanceFor(
  db: Kysely<CoreTables>,
  userId: string,
): Promise<readonly { readonly label: string; readonly text: string }[]> {
  const rules = (await personalizationFor(db, userId)).reviewerRules.trim();
  return rules === '' ? [] : [{ label: 'The person’s own rules (Settings › Personalization)', text: rules }];
}

/** The person's What's new record (a field never recorded, or not a string, is null). */
function whatsNewView(stored: Partial<WhatsNewSettings> | undefined): WhatsNewSettings {
  const field = (value: unknown) => (typeof value === 'string' ? value : null);
  return { seenVersion: field(stored?.seenVersion), autoOpenedVersion: field(stored?.autoOpenedVersion) };
}

async function getSettings(db: SettingsDb, userId: string): Promise<Settings> {
  const row = await rowOf(db, userId);
  if (row?.settings_updated_at != null) return settingsView(row.settings, row.settings_updated_at);
  // Never changed: the defaults, as of the account's creation.
  const user = await db.selectFrom('users').select('created_at').where('id', '=', userId).executeTakeFirstOrThrow();
  return settingsView({}, user.created_at);
}

export const settingsModule = defineModule({
  id: 'settings',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('getSettings', { response: settingsSchema }, async ({ ctx }) =>
      getSettings(settingsDb(ctx.db), signedIn(ctx).userId),
    );

    routes.add('updateSettings', { body: settingsPatchSchema, response: settingsSchema }, async ({ body, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = settingsDb(ctx.db);
      const patch: SettingsPatch = body;
      if (SECTIONS.every((section) => Object.keys(patch[section] ?? {}).length === 0)) return getSettings(db, userId);
      const row = await rowOf(db, userId);
      const stored: StoredSettings = row?.settings ?? {};
      const merged = Object.fromEntries(
        SECTIONS.map((section) => [section, { ...stored[section], ...patch[section] }]),
      ) as StoredSettings;
      const now = services.now();
      await db
        .insertInto('user_settings')
        .values({
          user_id: userId,
          settings: merged,
          settings_updated_at: now,
          display: {},
          display_updated_at: null,
          personalization: {},
          personalization_updated_at: null,
        })
        .onConflict((oc) => oc.column('user_id').doUpdateSet({ settings: merged, settings_updated_at: now }))
        .execute();
      return settingsView(merged, now);
    });

    routes.add('getPersonalization', { response: personalizationSchema }, async ({ ctx }) =>
      personalizationFor(ctx.db, signedIn(ctx).userId),
    );

    routes.add(
      'updatePersonalization',
      { body: personalizationPatchSchema, response: personalizationSchema },
      async ({ body, ctx }) => {
        const userId = signedIn(ctx).userId;
        const db = settingsDb(ctx.db);
        const patch: PersonalizationPatch = body;
        if (Object.keys(patch).length === 0) return personalizationFor(ctx.db, userId);
        for (const key of ['aboutYou', 'responseStyle'] as const) {
          if ((patch[key]?.length ?? 0) > PERSONALIZATION_MAX) {
            throw validation(`At most ${String(PERSONALIZATION_MAX)} characters.`);
          }
        }
        if ((patch.reviewerRules?.length ?? 0) > REVIEWER_GUIDANCE_MAX) {
          throw validation(`Reviewer rules: at most ${String(REVIEWER_GUIDANCE_MAX)} characters.`);
        }
        const row = await rowOf(db, userId);
        const merged = { ...row?.personalization, ...patch };
        const now = services.now();
        await db
          .insertInto('user_settings')
          .values({
            user_id: userId,
            settings: {},
            settings_updated_at: null,
            display: {},
            display_updated_at: null,
            personalization: merged,
            personalization_updated_at: now,
          })
          .onConflict((oc) =>
            oc.column('user_id').doUpdateSet({ personalization: merged, personalization_updated_at: now }),
          )
          .execute();
        return personalizationFor(ctx.db, userId);
      },
    );

    routes.add('getWhatsNewSettings', { response: whatsNewSettingsSchema }, async ({ ctx }) =>
      whatsNewView((await rowOf(settingsDb(ctx.db), signedIn(ctx).userId))?.whats_new),
    );

    // Eager: the read is inside the write, so two devices' changes at once never take a field backwards.
    routes.add(
      'updateWhatsNewSettings',
      { body: whatsNewSettingsPatchSchema, response: whatsNewSettingsSchema, transaction: 'eager' },
      async ({ body, ctx }) => {
        const userId = signedIn(ctx).userId;
        const db = settingsDb(ctx.db);
        const held = whatsNewView((await rowOf(db, userId))?.whats_new);
        const next: WhatsNewSettings = {
          seenVersion: newerVersion(held.seenVersion, body.seenVersion),
          autoOpenedVersion: newerVersion(held.autoOpenedVersion, body.autoOpenedVersion),
        };
        if (next.seenVersion === held.seenVersion && next.autoOpenedVersion === held.autoOpenedVersion) return held;
        await db
          .insertInto('user_settings')
          .values({
            user_id: userId,
            settings: {},
            settings_updated_at: null,
            display: {},
            display_updated_at: null,
            personalization: {},
            personalization_updated_at: null,
            whats_new: next,
          })
          .onConflict((oc) => oc.column('user_id').doUpdateSet({ whats_new: next }))
          .execute();
        return next;
      },
    );

    routes.add('getDisplayPreferences', { response: displayPreferencesSchema }, async ({ ctx }) => {
      const row = await rowOf(settingsDb(ctx.db), signedIn(ctx).userId);
      return displayView(row?.display ?? {}, row?.display_updated_at ?? null);
    });

    routes.add(
      'updateDisplayPreferences',
      { body: displayPreferencesPatchSchema, response: displayPreferencesSchema },
      async ({ body, ctx }) => {
        const userId = signedIn(ctx).userId;
        const db = settingsDb(ctx.db);
        const patch: DisplayPreferencesPatch = body;
        const row = await rowOf(db, userId);
        // An empty patch changes nothing (not even `updatedAt`: the device's newer copy must still win).
        if (Object.keys(patch).length === 0) return displayView(row?.display ?? {}, row?.display_updated_at ?? null);
        const merged = { ...row?.display, ...patch };
        const now = services.now();
        await db
          .insertInto('user_settings')
          .values({
            user_id: userId,
            settings: {},
            settings_updated_at: null,
            display: merged,
            display_updated_at: now,
            personalization: {},
            personalization_updated_at: null,
          })
          .onConflict((oc) => oc.column('user_id').doUpdateSet({ display: merged, display_updated_at: now }))
          .execute();
        return displayView(merged, now);
      },
    );
  },
});
