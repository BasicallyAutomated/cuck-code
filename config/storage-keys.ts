import { HUB, hubBuild } from './hub.ts';

/** The app's own key prefix; the hub build (config/hub.ts) uses `HUB.storagePrefix` instead. */
export const APP_STORAGE_PREFIX = 'app.v1.';

/** A storage key prefix: the app's, or the hub build's. */
export type StoragePrefix = typeof APP_STORAGE_PREFIX | typeof HUB.storagePrefix;

/**
 * Device-local storage keys. Brand-neutral and versioned so a rebrand never orphans or collides
 * with stored state. One format per key (see src/lib/storage.ts): `theme` is a RAW string
 * ('light' | 'dark' | 'system') because the pre-paint theme-boot script reads it synchronously — bump
 * its key suffix if that format ever changes; JSON keys use the versioned envelope instead.
 *
 * The hub build prefixes them `cuck.hub.v1.` (`storageKeysFor`): its frame shares the hub's origin, and so its
 * storage, with AutoHUB and every other page there.
 */
export function storageKeysFor<P extends StoragePrefix>(prefix: P) {
  return {
    theme: `${prefix}theme`,
    zoom: `${prefix}zoom`,
    sidebar: `${prefix}sidebar`,
    drafts: `${prefix}drafts`,
    /** Whether this device shows system notifications (capability `notifications.osNotifications`). */
    systemNotifications: `${prefix}system-notifications`,
    /** Whether a chat's voice bar reads replies aloud on this device (raw `on` / `off`; capability `media.sessionVoice`). */
    voiceReadAloud: `${prefix}voice-read-aloud`,
    /** The chat canvas's share of the width beside the conversation (capability `chat.canvas`). */
    chatCanvas: `${prefix}chat-canvas`,
    /** The chosen language (raw string: a LOCALES id or `system`; read before the first render, config/locales.ts). */
    locale: `${prefix}locale`,
    /** The tours each user has finished or skipped (capability `tours.enabled`). */
    tours: `${prefix}tours`,
    /** The agent panel's last chosen section, per session (raw string, suffixed `.<sessionId>`; Code tab). */
    agentSection: `${prefix}agent-section`,
    /**
     * The model and effort the person picked for a session (versioned JSON, suffixed `.<sessionId>`; Code tab and its
     * chats), so leaving, a reload or a new view keeps them. None: the defaults.
     */
    agentChoice: `${prefix}agent-choice`,
    /**
     * Each Code session's unsent composer text, by session id (versioned JSON; Code tab, its chats and the phone):
     * switching chats or a reload keeps it. The newest 200, none older than 30 days (src/features/code/state/drafts.ts)
     */
    agentDrafts: `${prefix}agent-drafts`,
    /**
     * The lane cards the person hid on this device (versioned JSON: `<laneId>:<merge state>`, newest last; Code tab):
     * a card hidden stays hidden until its lane's merge state changes.
     */
    laneCards: `${prefix}lane-cards`,
    /** What chat transcripts hide on this device (src/app/message-parts/transcript-filter.ts): versioned JSON. */
    transcriptFilter: `${prefix}transcript-filter`,
    /** The user's answer to analytics (`granted` / `denied`; capability `analytics.events`). */
    analyticsConsent: `${prefix}analytics-consent`,
    /** The server's last flag values (capability `flags.remote`), for an offline start. */
    flags: `${prefix}flags`,
    /** Dev and e2e builds only: flag overrides from the Lab's Platform view. */
    flagOverrides: `${prefix}flag-overrides`,
    /**
     * Personalisation (capability group `personalize`): the theme and accessibility choices as RAW JSON (no
     * envelope), because theme-boot reads it synchronously before the first paint (config/personalize.ts › the shape).
     */
    personalize: `${prefix}personalize`,
    /**
     * The newest release whose notes this device has read, and the last version What's new opened for by itself
     * (versioned JSON; capability `help.whatsNew`). In a build with people the account holds each person's (accounts
     * phase 6): this is then only what the device held before, taken up by an account that has nothing yet.
     */
    whatsNewSeen: `${prefix}whats-new-seen`,
    /**
     * In a build with people: this device's copy of each person's What's new record, newest last, at most 20 (versioned
     * JSON; accounts phase 6, src/app/help/whats-new-account.ts): used while the account can't be read, then written up.
     */
    whatsNewPeople: `${prefix}whats-new-people`,
    /** The consent record: policy version, date, each category's answer (capability `privacy.consentBanner`). */
    consent: `${prefix}consent`,
    /**
     * This device's web push registration (capability `reach.webPush`): the server's subscription id, and whether the
     * user set the soft ask aside ("Not now").
     */
    push: `${prefix}push`,
    /** Whether this device has seen the app's intro (capability `mascot.intro: 'first-launch'`). */
    intro: `${prefix}intro`,
    /** The Spending tab's last chosen period (raw string: `today`, `7d`, `30d`, `month` or `custom`). */
    spendPeriod: `${prefix}spend-period`,
    /**
     * The organisation this device acts in (raw string: its id; accounts phase 2e, capability `code.localMode`). None:
     * the person's personal one. src/app/shell/account/account-choice.ts reads it once per load.
     */
    account: `${prefix}account`,
    /**
     * The people who have had a machine assigned to them on this device (versioned JSON: person ids; accounts phase 5):
     * the Machines page's address tells one whose last machine was unassigned so, not "not found".
     */
    machinesHeld: `${prefix}machines-held`,
    /**
     * The hub page only: when its tabs may next ask the hub to renew its sign-in (raw JSON, shared by every tab of the
     * hub's origin; src/platform/hub-session-refresh.ts).
     */
    hubSessionRefresh: `${prefix}hub-session-refresh`,
  } as const;
}

/** This build's prefix. */
const STORAGE_PREFIX: StoragePrefix = hubBuild() ? HUB.storagePrefix : APP_STORAGE_PREFIX;

/** This build's keys (the hub build's are prefixed; every other build's are `app.v1.*`). */
export const STORAGE_KEYS = storageKeysFor(STORAGE_PREFIX);

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/**
 * Per-tab (sessionStorage) keys, versioned JSON envelopes, for the tab's lifetime (a desktop app's launch).
 */
export const SESSION_STORAGE_KEYS = {
  /** Dev and e2e builds only: the dev gallery's tuning panel (`/__gallery?tune`): open or not, its last values. */
  galleryTune: `${STORAGE_PREFIX}gallery-tune`,
  /** Whether this launch has played the app's intro (capability `mascot.intro: 'every-launch'`). */
  intro: `${STORAGE_PREFIX}intro`,
} as const;
