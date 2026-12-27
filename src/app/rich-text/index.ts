/**
 * The app's side of the rich-text editor (packages/ui/src/RichText): what the library cannot know, wired once for every
 * surface that writes (Documents, the chat canvas, the rich composer, the gallery):
 *
 *  - `useMarkdownFormat()`: GFM markdown parsed by the app's markdown worker (`MarkdownClient.toEditorDoc`), so no
 *    markdown parser ever runs on the main thread; serialised by the library.
 *  - `markdownSourceEditor`: the "Markdown" source view's field: the library's CodeEditor with the markdown grammar
 *    (highlighted, wrapped, no line numbers; its engine is a lazy chunk loaded when the source view first opens).
 *  - `useRichTextImages()`: images upload through `ApiClient.upload` and load through the media proxy
 *    (`ApiClient.fetchImage`).
 *  - `openRichTextLink`: a link opens through the platform's external-URL policy, never by navigating.
 *  - `useRichTextShortcutsHelp()`: while an editor is on screen, the keyboard-shortcuts help ("?") lists its
 *    shortcuts (the editor handles them itself; these entries never fire).
 */
import { createElement, useEffect, useMemo } from 'react';
import type { Platform } from '../../platform/types.ts';
import type { ApiClient } from '../../api/client.ts';
import type { ShortcutRegistry } from '../../lib/keyboard.ts';
import {
  CodeEditor,
  createMarkdownFormat,
  richTextShortcuts,
  type RichTextFormat,
  type RichTextImages,
  type RichTextSourceEditorProps,
} from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { useShortcutRegistry } from '../shell/shortcuts.ts';

/** Markdown through the app's worker (rejects when the worker is gone: the editor then shows the source). */
export function useMarkdownFormat(): RichTextFormat {
  const { markdown } = useServices();
  return useMemo(
    () =>
      createMarkdownFormat((source) =>
        markdown.toEditorDoc === undefined
          ? Promise.reject(new Error('markdown: no editor parse'))
          : markdown.toEditorDoc(source),
      ),
    [markdown],
  );
}

/** Lines the source view shows before it scrolls (it grows with the text up to this). */
const SOURCE_MAX_LINES = 30;

/**
 * The source view's field: the markdown in the library's CodeEditor (the markdown grammar, long lines wrapped, no
 * gutter). Tab indents a list item; Escape then Tab moves focus on (the editor's own rule).
 */
export function markdownSourceEditor(props: RichTextSourceEditorProps) {
  return createElement(CodeEditor, {
    label: props.label,
    value: props.value,
    onChange: props.onChange,
    language: 'markdown',
    readOnly: props.readOnly,
    lineWrapping: true,
    lineNumbers: false,
    height: 'auto',
    maxLines: SOURCE_MAX_LINES,
  });
}

/** Images through the app's uploads and media proxy. */
export function richTextImages(api: ApiClient): RichTextImages {
  return {
    upload: async (file, signal) => {
      const handle = api.upload(file, { name: file.name, mimeType: file.type });
      const cancel = (): void => {
        handle.cancel();
      };
      signal.addEventListener('abort', cancel, { once: true });
      const outcome = await handle.done;
      signal.removeEventListener('abort', cancel);
      if (outcome.kind === 'cancelled') return null;
      if (outcome.kind === 'error') throw new Error(outcome.error.code);
      const src = outcome.attachment.url;
      if (src === null) throw new Error('upload: no url yet');
      return { src };
    },
    load: (src, signal) => api.fetchImage(src, { signal }),
    accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  };
}

export function useRichTextImages(): RichTextImages {
  const { api } = useServices();
  return useMemo(() => richTextImages(api), [api]);
}

/** Opens a link from the editor through the platform (http(s) and mailto only; anything else is refused). */
export function openRichTextLink(platform: Platform, href: string): void {
  void platform.openExternal(href);
}

/** The id prefix of the editor's entries in the shortcut registry. */
export const RICH_TEXT_SHORTCUT_PREFIX = 'rich-text-';

/** How many editors list their shortcuts in each registry, and how to take the entries out again. */
const listings = new WeakMap<ShortcutRegistry, { count: number; readonly off: readonly (() => void)[] }>();

/**
 * Lists the editor's shortcuts in the keyboard-shortcuts help while `active` (an editor is on screen). They are
 * conditional entries that never fire (`when` is false): the editor's own keymap handles the keys. Several editors
 * on screen at once (the canvas beside a rich composer) share one listing.
 */
export function useRichTextShortcutsHelp(active: boolean): void {
  const registry = useShortcutRegistry();
  useEffect(() => {
    if (!active) return undefined;
    const current = listings.get(registry);
    if (current === undefined) {
      const off = richTextShortcuts().map((shortcut) =>
        registry.register({
          id: `${RICH_TEXT_SHORTCUT_PREFIX}${shortcut.id}`,
          bindings: { default: shortcut.chord },
          label: shortcut.label,
          when: () => false,
          handler: () => undefined,
        }),
      );
      listings.set(registry, { count: 1, off });
    } else {
      current.count += 1;
    }
    return () => {
      const listing = listings.get(registry);
      if (listing === undefined) return;
      listing.count -= 1;
      if (listing.count > 0) return;
      for (const unregister of listing.off) unregister();
      listings.delete(registry);
    };
  }, [active, registry]);
}
