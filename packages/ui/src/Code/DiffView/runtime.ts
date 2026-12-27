/**
 * DiffView's engine (its own lazy chunk: @codemirror/merge over the editor's theme and languages). DiffView.tsx loads
 * it on first mount and drives one `DiffViewController`:
 *  - `split`: a MergeView, the original (editor A) on the inline-start side and the changed text (B) beside it, lines
 *    aligned; `unified`: one editor on the changed text with each removed chunk drawn above its replacement
 *    (unifiedMergeView). Both read-only (the caret still moves, so the keyboard can read and search them), both
 *    with unchanged stretches folded on request.
 *  - Hunk slots: for each hunk of the edit, a block widget above its first changed line in the changed text (B, or
 *    the unified editor). The widget's element is handed to DiffView (`onSlot`), which renders the hunk's
 *    HunkActions into it through a React portal: the controls stay React components with the catalog's words,
 *    and CodeMirror ignores the events inside them.
 * Texts, layout and folding rebuild the view (rare); the language and the hunk slots update in place.
 */
import { defaultKeymap } from '@codemirror/commands';
import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  keymap,
  lineNumbers,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import { loadCodeLanguage } from '../languages.ts';
import { codePhrases } from '../CodeEditor/phrases.ts';
import { codeTheme, hairline } from '../CodeEditor/theme.ts';

/** One hunk's slot: where its controls go (a 1-based line of the changed text). */
export interface HunkSlot {
  readonly index: number;
  readonly line: number;
}

export interface DiffViewConfig {
  readonly original: string;
  readonly modified: string;
  readonly layout: 'split' | 'unified';
  readonly collapseUnchanged: boolean;
  readonly lineWrapping: boolean;
  /** Accessible names: the original side, the changed side (or the unified editor). */
  readonly originalLabel: string;
  readonly modifiedLabel: string;
  readonly fill: boolean;
}

export interface DiffViewCallbacks {
  /** A hunk's slot element appeared (`element`) or went away (null). */
  readonly onSlot: (index: number, element: HTMLElement | null) => void;
}

export interface DiffViewController {
  setLanguage(language: string | null): void;
  setSlots(slots: readonly HunkSlot[]): void;
  destroy(): void;
  /** The editors (A then B in split; one in unified), for tests. */
  readonly views: readonly EditorView[];
}

/** Unchanged stretches longer than `minSize` lines fold, keeping `margin` lines of context around each change. */
const COLLAPSE = { margin: 3, minSize: 4 } as const;

class HunkSlotWidget extends WidgetType {
  readonly index: number;
  readonly #callbacks: { readonly current: DiffViewCallbacks };

  constructor(index: number, callbacks: { readonly current: DiffViewCallbacks }) {
    super();
    this.index = index;
    this.#callbacks = callbacks;
  }

  override eq(other: HunkSlotWidget): boolean {
    return other.index === this.index;
  }

  toDOM(): HTMLElement {
    const element = document.createElement('div');
    element.className = 'cm-hunkSlot';
    element.dataset['hunk'] = String(this.index);
    this.#callbacks.current.onSlot(this.index, element);
    return element;
  }

  override destroy(element: HTMLElement): void {
    this.#callbacks.current.onSlot(this.index, null);
    element.remove();
  }

  /** The controls inside are React's: CodeMirror leaves their events alone. */
  override ignoreEvent(): boolean {
    return true;
  }

  override get estimatedHeight(): number {
    return -1;
  }
}

const setSlotsEffect = StateEffect.define<readonly HunkSlot[]>();

function slotField(callbacks: { readonly current: DiffViewCallbacks }): StateField<DecorationSet> {
  const build = (state: EditorState, slots: readonly HunkSlot[]): DecorationSet => {
    const doc = state.doc;
    const ranges: Range<Decoration>[] = [...slots]
      .sort((a, b) => a.line - b.line || a.index - b.index)
      .map((slot) => {
        const line = doc.line(Math.min(Math.max(slot.line, 1), doc.lines));
        // Side -2: above the merge view's own deleted-chunk widget (side -1) at the same place.
        return Decoration.widget({ widget: new HunkSlotWidget(slot.index, callbacks), block: true, side: -2 }).range(
          line.from,
        );
      });
    return Decoration.set(ranges, true);
  };
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, transaction) {
      let next = value.map(transaction.changes);
      for (const effect of transaction.effects)
        if (effect.is(setSlotsEffect)) next = build(transaction.state, effect.value);
      return next;
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

/** `fill`: the host's height, the merge view (or the editor) scrolls; `auto`: up to `--_code-max-lines` lines. */
const FILL = EditorView.theme({ '&': { height: '100%' } });
const AUTO = EditorView.theme({
  '.cm-scroller': { maxBlockSize: 'calc(var(--_code-max-lines) * 1lh + var(--cc-space-4))' },
});
/** The hunk slot: a row between lines, on the code surface's sunken tone so it reads as chrome, not code. */
const SLOT_THEME = EditorView.theme({
  '.cm-hunkSlot': {
    backgroundColor: 'var(--cc-color-surface-sunken)',
    borderBlock: hairline('--cc-color-border'),
    fontFamily: 'var(--cc-font-sans)',
  },
});

function sharedExtensions(label: string, language: Compartment, wrapping: boolean): Extension[] {
  return [
    language.of([]),
    EditorState.readOnly.of(true),
    // tabindex: an explicit tab stop (contenteditable is one already) so the scroller is a keyboard-reachable region
    // for checkers too (axe's scrollable-region-focusable counts tabindex only).
    EditorView.contentAttributes.of({ 'aria-label': label, 'aria-readonly': 'true', tabindex: '0' }),
    wrapping ? EditorView.lineWrapping : [],
    lineNumbers(),
    drawSelection(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([...defaultKeymap, ...searchKeymap]),
    codeTheme,
    SLOT_THEME,
    codePhrases(),
  ];
}

export function createDiffView(
  parent: HTMLElement,
  config: DiffViewConfig,
  callbacks: { readonly current: DiffViewCallbacks },
): DiffViewController {
  const field = slotField(callbacks);
  const languages: Compartment[] = [];
  let languageId: string | null = null;
  let merge: MergeView | null = null;
  let views: EditorView[];
  const collapse = config.collapseUnchanged ? COLLAPSE : undefined;
  const size = config.fill ? FILL : AUTO;

  if (config.layout === 'split') {
    const a = new Compartment();
    const b = new Compartment();
    languages.push(a, b);
    merge = new MergeView({
      a: { doc: config.original, extensions: [...sharedExtensions(config.originalLabel, a, config.lineWrapping)] },
      b: {
        doc: config.modified,
        extensions: [...sharedExtensions(config.modifiedLabel, b, config.lineWrapping), field],
      },
      parent,
      gutter: true,
      highlightChanges: true,
      ...(collapse === undefined ? {} : { collapseUnchanged: collapse }),
    });
    views = [merge.a, merge.b];
    // The merge view scrolls as one (its editors grow with their text): sized through CSSOM, which the CSP allows.
    merge.dom.style.overflowY = 'auto';
    if (config.fill) merge.dom.style.blockSize = '100%';
    else merge.dom.style.maxBlockSize = 'calc(var(--_code-max-lines) * 1lh + var(--cc-space-4))';
  } else {
    const compartment = new Compartment();
    languages.push(compartment);
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: config.modified,
        extensions: [
          ...sharedExtensions(config.modifiedLabel, compartment, config.lineWrapping),
          size,
          unifiedMergeView({
            original: config.original,
            mergeControls: false,
            gutter: true,
            highlightChanges: true,
            syntaxHighlightDeletions: true,
            ...(collapse === undefined ? {} : { collapseUnchanged: collapse }),
          }),
          field,
        ],
      }),
    });
    views = [view];
  }
  const slotView = views.at(-1);

  return {
    views,
    setLanguage(id) {
      if (id === languageId) return;
      languageId = id;
      const load = loadCodeLanguage(id);
      if (load === null) {
        views.forEach((view, at) => {
          const compartment = languages[at];
          if (compartment !== undefined) view.dispatch({ effects: compartment.reconfigure([]) });
        });
        return;
      }
      void load.then(
        (support) => {
          if (languageId !== id) return;
          views.forEach((view, at) => {
            const compartment = languages[at];
            if (compartment !== undefined) view.dispatch({ effects: compartment.reconfigure(support) });
          });
        },
        () => {
          // The grammar's chunk failed to load: the diff stays plain text.
        },
      );
    },
    setSlots(slots) {
      slotView?.dispatch({ effects: setSlotsEffect.of(slots) });
    },
    destroy() {
      if (merge === null) {
        for (const view of views) view.destroy();
      } else merge.destroy();
    },
  };
}
