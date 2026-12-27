/**
 * The editor's inline completions — "/" (blocks, SlashCommandMenu) and "@" (people, MentionSuggest) — as Tiptap
 * Suggestion plugins that only report what is being typed. The popups are the library's own (React), driven by
 * `SuggestionBridge`: the plugin finds the trigger and the query, the editor component draws the list and handles
 * its keys (the plugin hands them over while the list is open).
 *
 * Neither triggers inside code (a code block, math, inline code), and "/" only at the start of a word.
 */
import { Extension, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { exitSuggestion, Suggestion } from '@tiptap/suggestion';

export type SuggestionKind = 'slash' | 'mention';

/** What is being typed after a trigger, and where. */
export interface ActiveSuggestion {
  readonly kind: SuggestionKind;
  readonly query: string;
  readonly range: Range;
  /** The query's box on screen (the popup's anchor). */
  readonly rect: () => DOMRect | null;
}

/** The editor component's side: told what changes, asked about keys while a list is open. */
export interface SuggestionBridge {
  readonly onChange: (suggestion: ActiveSuggestion | null) => void;
  /** A key while the list is open: true when the list used it (the editor then does nothing with it). */
  readonly onKeyDown: (event: KeyboardEvent) => boolean;
}

export const SLASH_KEY = new PluginKey('richTextSlash');
export const MENTION_KEY = new PluginKey('richTextMention');

/** Closes an open "/" or "@" list (Escape, a pick, a press outside). */
export function exitSuggestions(view: Parameters<typeof exitSuggestion>[0]): void {
  exitSuggestion(view, SLASH_KEY);
  exitSuggestion(view, MENTION_KEY);
}

export interface SuggestionsOptions {
  readonly slash: boolean;
  readonly mention: boolean;
  readonly bridge: SuggestionBridge;
}

export function suggestionsExtension({ slash, mention, bridge }: SuggestionsOptions) {
  return Extension.create({
    name: 'richTextSuggestions',
    addProseMirrorPlugins() {
      const editor = this.editor;
      const plugin = (kind: SuggestionKind, char: string, pluginKey: PluginKey) =>
        Suggestion({
          editor,
          char,
          pluginKey,
          allowSpaces: false,
          allowedPrefixes: [' ', '(', '[', '"', '\u00a0'],
          decorationClass: 'rich-text-suggestion',
          allow: ({ state, range }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code === true) return false;
            const codeMarks = [state.schema.marks['code'], state.schema.marks['math']];
            return !codeMarks.some((mark) => mark !== undefined && state.doc.rangeHasMark(range.from, range.to, mark));
          },
          items: () => [],
          render: () => ({
            onStart: (props) => {
              bridge.onChange({
                kind,
                query: props.query,
                range: props.range,
                rect: () => props.clientRect?.() ?? null,
              });
            },
            onUpdate: (props) => {
              bridge.onChange({
                kind,
                query: props.query,
                range: props.range,
                rect: () => props.clientRect?.() ?? null,
              });
            },
            onExit: () => {
              bridge.onChange(null);
            },
            onKeyDown: ({ event }) => bridge.onKeyDown(event),
          }),
        });
      return [
        ...(slash ? [plugin('slash', '/', SLASH_KEY)] : []),
        ...(mention ? [plugin('mention', '@', MENTION_KEY)] : []),
      ];
    },
  });
}
