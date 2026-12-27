/**
 * The emoji catalog the EmojiPicker reads: names and search keywords per emoji, loaded on demand through the loader a
 * host installs (`installEmojiNames`). The names are copy (each is announced as its button's name and matched by
 * search), so the kit holds none: the app installs a loader over its per-language modules
 * (src/app/kit-emoji.ts); a host without one shows the picker's load-failed state. The emoji themselves are data.
 * The promise is shared: every picker waits for one load.
 */
import { LOCALE } from '@cuckcode/ui/internal/strings/locale.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';

/** Picker order. Category titles are catalog copy: `ui.chat.emoji.categories.<id>`. */
export const EMOJI_CATEGORIES = ['smileys', 'people', 'nature', 'food', 'activities', 'objects', 'symbols'] as const;
export type EmojiCategoryId = (typeof EMOJI_CATEGORIES)[number];

/** One row of a language's module: the emoji (a grapheme), its name (sentence case) and extra search words. */
export type EmojiRow = readonly [emoji: string, name: string, keywords: string];

/** A language's emoji module: rows per category, in picker order. */
export type EmojiModule = Readonly<Record<EmojiCategoryId, readonly EmojiRow[]>>;

export interface EmojiEntry {
  readonly emoji: string;
  /** Its name: the button's accessible name, from the host's module. */
  readonly name: CopyText;
  /** The name and keywords in lower case, for search. */
  readonly terms: string;
}

export interface EmojiCatalog {
  readonly categories: readonly { readonly id: EmojiCategoryId; readonly entries: readonly EmojiEntry[] }[];
  /** Every entry by its emoji (the "Recently used" list stores emoji only). */
  readonly byEmoji: ReadonlyMap<string, EmojiEntry>;
}

export type EmojiNamesLoader = () => Promise<EmojiModule>;

let loader: EmojiNamesLoader | undefined;
let pending: Promise<EmojiCatalog> | undefined;

/** Installs the host's loader of emoji names for the active language. Drops a catalog loaded by an earlier one. */
export function installEmojiNames(next: EmojiNamesLoader): void {
  loader = next;
  pending = undefined;
}

/** Loads the emoji catalog once (a failed load is retried on the next call). */
export function loadEmojiCatalog(): Promise<EmojiCatalog> {
  if (loader === undefined) return Promise.reject(new Error('@cuckcode/chat-ui: no emoji names installed'));
  pending ??= loader().then(
    (emoji) => {
      const byEmoji = new Map<string, EmojiEntry>();
      const categories = EMOJI_CATEGORIES.map((id) => ({
        id,
        entries: emoji[id].map(([glyph, name, keywords]) => {
          // The module is the host's copy: its names are CopyText by construction.
          const entry: EmojiEntry = {
            emoji: glyph,
            name: name as CopyText,
            terms: `${name} ${keywords}`.toLocaleLowerCase(LOCALE),
          };
          byEmoji.set(glyph, entry);
          return entry;
        }),
      }));
      return { categories, byEmoji };
    },
    (error: unknown) => {
      pending = undefined;
      throw error;
    },
  );
  return pending;
}
