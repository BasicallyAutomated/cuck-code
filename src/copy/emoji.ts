/**
 * The emoji catalog's app half: per-language name modules (./en/emoji.ts, ./de/emoji.ts), each its own lazy chunk,
 * handed to the chat kit's picker (packages/chat-ui/src/EmojiPicker/emoji-catalog.ts) as its loader. A language
 * without its own module (a partial one) uses English. `installAppEmojiNames()` runs once at start (src/app/kit-emoji.ts).
 */
import { installEmojiNames, type EmojiModule } from '@cuckcode/chat-ui/internal/EmojiPicker/emoji-catalog.ts';
import { LOCALE_ID } from './index.ts';

export type {
  EmojiCatalog,
  EmojiCategoryId,
  EmojiEntry,
} from '@cuckcode/chat-ui/internal/EmojiPicker/emoji-catalog.ts';
export { EMOJI_CATEGORIES, loadEmojiCatalog } from '@cuckcode/chat-ui/internal/EmojiPicker/emoji-catalog.ts';

const EMOJI_LOADERS: Readonly<Record<string, () => Promise<{ readonly emoji: EmojiModule }>>> = {
  de: () => import('./de/emoji.ts'),
  // @gen:emoji-loaders (new languages go above this line)
};

export function installAppEmojiNames(): void {
  installEmojiNames(() => (EMOJI_LOADERS[LOCALE_ID] ?? (() => import('./en/emoji.ts')))().then(({ emoji }) => emoji));
}
