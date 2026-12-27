/**
 * CodeEditor's engine (its own lazy chunk: CodeMirror 6 and the brand theme). CodeEditor.tsx loads it on first
 * mount and drives one `CodeEditorController` per editor: each option lives in a Compartment, so a prop change
 * reconfigures only that part, and the callbacks are read through a ref, so a new handler never rebuilds anything.
 *
 * Keyboard (CodeMirror's defaults plus): Mod+F search, Mod+Z/Mod+Shift+Z undo/redo, Ctrl+Space completion, F8 /
 * Shift+F8 next/previous problem, Mod+Shift+M the problems panel, Mod+S `onSave`, F12 `onDefinition`. Tab indents
 * (`tabIndents`); Escape then Tab moves focus out, and Ctrl+M (Shift+Alt+M on macOS) toggles Tab between indenting
 * and moving focus (CodeMirror's accessibility guidance).
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language';
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorSelection, EditorState, type Extension, type Text } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  hoverTooltip,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from '@codemirror/view';
import type { CodeCompletionItem, CodeCompletionKind, CodePosition } from '../../contract/app-contract.generated.ts';
import type { CodeCompletionRequest, CodeCursor, CodeEditorDiagnostic } from '../../types.ts';
import { loadCodeLanguage } from '../languages.ts';
import { codePhrases } from './phrases.ts';
import { codeTheme } from './theme.ts';

/** The callbacks, read at call time (a ref the component keeps current). */
export interface CodeEditorCallbacks {
  readonly onChange?: ((value: string) => void) | undefined;
  readonly onComplete?:
    ((request: CodeCompletionRequest, signal: AbortSignal) => Promise<readonly CodeCompletionItem[]>) | undefined;
  readonly onHover?: ((position: CodePosition, signal: AbortSignal) => Promise<string | null>) | undefined;
  readonly onDefinition?: ((position: CodePosition) => void) | undefined;
  readonly onCursorChange?: ((cursor: CodeCursor) => void) | undefined;
  readonly onSave?: (() => void) | undefined;
}

export interface CodeEditorConfig {
  readonly label: string;
  readonly language: string | null;
  readonly readOnly: boolean;
  readonly lineWrapping: boolean;
  readonly lineNumbers: boolean;
  readonly tabIndents: boolean;
  /** Which optional engines the callbacks ask for (completion, hover, go to definition). */
  readonly completion: boolean;
  readonly hover: boolean;
  readonly definition: boolean;
  readonly save: boolean;
  /** `fill`: the editor takes its host's height. */
  readonly fill: boolean;
}

export interface CodeEditorController {
  /** Applies a changed config (only the compartments that changed are reconfigured). */
  configure(config: CodeEditorConfig): void;
  /** The document from outside: a new `documentKey` replaces the state; the same key applies it as one change. */
  setValue(value: string, documentKey: string | undefined): void;
  setDiagnostics(diagnostics: readonly CodeEditorDiagnostic[]): void;
  focus(): void;
  revealLine(line: number, column?: number): void;
  openSearch(): void;
  destroy(): void;
  readonly view: EditorView;
}

/** Marks transactions that carry outside changes (not the user's): they never echo back through `onChange`. */
const external = Annotation.define<boolean>();

const COMPLETION_TYPES: Readonly<Record<CodeCompletionKind, string>> = {
  function: 'function',
  variable: 'variable',
  class: 'class',
  interface: 'interface',
  property: 'property',
  keyword: 'keyword',
  module: 'namespace',
  text: 'text',
};

/** An LSP position (0-based line, UTF-16 character) as a document offset, clamped into the document. */
export function offsetOf(doc: Text, position: CodePosition): number {
  const lineNumber = Math.min(Math.max(position.line + 1, 1), doc.lines);
  const line = doc.line(lineNumber);
  return line.from + Math.min(Math.max(position.character, 0), line.length);
}

/** A document offset as an LSP position. */
export function positionOf(doc: Text, offset: number): CodePosition {
  const clamped = Math.min(Math.max(offset, 0), doc.length);
  const line = doc.lineAt(clamped);
  return { line: line.number - 1, character: clamped - line.from };
}

/** The props' diagnostics as CodeMirror's (offsets in this document; an empty range covers one character). */
export function toDiagnostics(doc: Text, diagnostics: readonly CodeEditorDiagnostic[]): Diagnostic[] {
  return diagnostics.map((diagnostic) => {
    const from = offsetOf(doc, diagnostic.range.start);
    let to = Math.max(from, offsetOf(doc, diagnostic.range.end));
    if (to === from && from < doc.length && doc.sliceString(from, from + 1) !== '\n') to = from + 1;
    return {
      from,
      to,
      severity: diagnostic.severity,
      message: diagnostic.message,
      ...(diagnostic.source === null
        ? {}
        : { source: diagnostic.code === null ? diagnostic.source : `${diagnostic.source} ${diagnostic.code}` }),
    };
  });
}

/** The smallest change turning `from` into `to` (common prefix and suffix kept), so the cursor survives. */
export function minimalChange(from: string, to: string): { from: number; to: number; insert: string } | null {
  if (from === to) return null;
  let start = 0;
  const shortest = Math.min(from.length, to.length);
  while (start < shortest && from.charCodeAt(start) === to.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < shortest - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) {
    end += 1;
  }
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** How many unacknowledged onChange values the editor remembers (more than a burst of typing between two renders). */
const ECHO_LIMIT = 256;

/**
 * The documents the editor sent through onChange that its owner has not handed back as `value` yet. A controlled
 * owner renders later than the user types (a phone, a loaded engine): `value` can arrive as one of these while the
 * document has already moved on, and applying it would delete what was typed since. Such a value is an echo of the
 * editor's own past and is ignored; any other value is an outside change and wins.
 */
export class EchoLedger {
  readonly #sent: string[] = [];

  sent(value: string): void {
    this.#sent.push(value);
    if (this.#sent.length > ECHO_LIMIT) this.#sent.shift();
  }

  /** True when `value` is one the editor sent: it, and everything sent before it, are then acknowledged. */
  acknowledge(value: string): boolean {
    const at = this.#sent.lastIndexOf(value);
    if (at === -1) return false;
    this.#sent.splice(0, at + 1);
    return true;
  }

  clear(): void {
    this.#sent.length = 0;
  }
}

/** `fill`: the host's height. */
const FILL = EditorView.theme({ '&': { height: '100%' } });
/** `auto`: as tall as the text, up to `--_code-max-lines` lines (set on the host by CodeEditor), then it scrolls. */
const AUTO = EditorView.theme({
  '.cm-scroller': { maxBlockSize: 'calc(var(--_code-max-lines) * 1lh + var(--cc-space-4))' },
});

function cursorOf(state: EditorState): CodeCursor {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const selected = state.selection.ranges.reduce((sum, range) => sum + (range.to - range.from), 0);
  return { line: line.number, column: head - line.from + 1, selected };
}

export function createCodeEditor(
  parent: HTMLElement,
  initial: { readonly value: string; readonly config: CodeEditorConfig },
  callbacks: { readonly current: CodeEditorCallbacks },
): CodeEditorController {
  const compartments = {
    language: new Compartment(),
    readOnly: new Compartment(),
    wrapping: new Compartment(),
    gutters: new Compartment(),
    tabs: new Compartment(),
    label: new Compartment(),
    completion: new Compartment(),
    hover: new Compartment(),
    keys: new Compartment(),
    size: new Compartment(),
  };
  let config = initial.config;
  /** The language whose support is loading or loaded (a stale load is dropped). */
  let languageId: string | null = null;

  const completionSource = async (context: CompletionContext): Promise<CompletionResult | null> => {
    const ask = callbacks.current.onComplete;
    if (ask === undefined) return null;
    const word = context.matchBefore(/[\w$]*/);
    const from = word?.from ?? context.pos;
    const prefix = word?.text ?? '';
    const afterDot = context.state.sliceDoc(from - 1, from) === '.';
    if (!context.explicit && prefix === '' && !afterDot) return null;
    const controller = new AbortController();
    context.addEventListener('abort', () => {
      controller.abort();
    });
    let items: readonly CodeCompletionItem[];
    try {
      items = await ask(
        { position: positionOf(context.state.doc, context.pos), prefix, explicit: context.explicit },
        controller.signal,
      );
    } catch {
      return null;
    }
    if (controller.signal.aborted) return null;
    const options: Completion[] = items.map((item) => ({
      label: item.label,
      type: COMPLETION_TYPES[item.kind],
      ...(item.detail === null ? {} : { detail: item.detail }),
      ...(item.insertText === null ? {} : { apply: item.insertText }),
    }));
    return { from, options, validFor: /^[\w$]*$/ };
  };

  let hoverAbort: AbortController | null = null;
  const hover = hoverTooltip(async (view, pos) => {
    const ask = callbacks.current.onHover;
    if (ask === undefined) return null;
    hoverAbort?.abort();
    const controller = new AbortController();
    hoverAbort = controller;
    let text: string | null;
    try {
      text = await ask(positionOf(view.state.doc, pos), controller.signal);
    } catch {
      return null;
    }
    if (controller.signal.aborted || text === null || text === '') return null;
    const shown = text;
    return {
      pos,
      above: true,
      create: () => {
        const dom = document.createElement('div');
        dom.textContent = shown;
        return { dom };
      },
    };
  });

  const definitionAt = (view: EditorView, offset: number): boolean => {
    const go = callbacks.current.onDefinition;
    if (go === undefined) return false;
    go(positionOf(view.state.doc, offset));
    return true;
  };

  const ownKeys = (current: CodeEditorConfig): Extension =>
    keymap.of([
      ...(current.save
        ? [
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                callbacks.current.onSave?.();
                return true;
              },
            },
          ]
        : []),
      ...(current.definition
        ? [{ key: 'F12', run: (view: EditorView) => definitionAt(view, view.state.selection.main.head) }]
        : []),
    ]);

  const parts = (current: CodeEditorConfig) => ({
    readOnly: [
      EditorState.readOnly.of(current.readOnly),
      EditorView.contentAttributes.of(current.readOnly ? { 'aria-readonly': 'true' } : {}),
    ],
    wrapping: current.lineWrapping ? EditorView.lineWrapping : [],
    gutters: current.lineNumbers
      ? [lineNumbers(), highlightActiveLineGutter(), foldGutter(), lintGutter()]
      : [lintGutter()],
    tabs: current.tabIndents ? keymap.of([indentWithTab]) : [],
    // An explicit tab stop on the content (it is one already, being contenteditable): the scroller around it is a
    // scrollable region, and checkers (axe's scrollable-region-focusable) only count tabindex as focusable content.
    label: EditorView.contentAttributes.of({ 'aria-label': current.label, tabindex: '0' }),
    completion: current.completion
      ? autocompletion({ override: [completionSource], icons: false })
      : autocompletion({ icons: false }),
    hover: current.hover ? hover : [],
    keys: ownKeys(current),
    size: current.fill ? FILL : AUTO,
  });

  const echoes = new EchoLedger();
  const listener = EditorView.updateListener.of((update: ViewUpdate) => {
    const onChange = callbacks.current.onChange;
    if (
      onChange !== undefined &&
      update.docChanged &&
      !update.transactions.some((tr) => tr.annotation(external) === true)
    ) {
      const doc = update.state.doc.toString();
      echoes.sent(doc);
      onChange(doc);
    }
    if (update.docChanged || update.selectionSet) callbacks.current.onCursorChange?.(cursorOf(update.state));
  });

  const definitionClicks = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (callbacks.current.onDefinition === undefined || !(event.metaKey || event.ctrlKey) || event.button !== 0) {
        return false;
      }
      const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (offset === null) return false;
      event.preventDefault();
      return definitionAt(view, offset);
    },
  });

  const stateFor = (doc: string): EditorState => {
    const current = parts(config);
    return EditorState.create({
      doc,
      extensions: [
        compartments.language.of([]),
        compartments.readOnly.of(current.readOnly),
        compartments.wrapping.of(current.wrapping),
        compartments.gutters.of(current.gutters),
        compartments.tabs.of(current.tabs),
        compartments.label.of(current.label),
        compartments.completion.of(current.completion),
        compartments.hover.of(current.hover),
        compartments.keys.of(current.keys),
        compartments.size.of(current.size),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          ...lintKeymap,
        ]),
        definitionClicks,
        listener,
        codeTheme,
        codePhrases(),
      ],
    });
  };

  const view = new EditorView({ state: stateFor(initial.value), parent });
  let documentKey: string | undefined;

  const applyLanguage = (id: string | null): void => {
    if (id === languageId) return;
    languageId = id;
    const load = loadCodeLanguage(id);
    if (load === null) {
      view.dispatch({ effects: compartments.language.reconfigure([]) });
      return;
    }
    void load.then(
      (support) => {
        if (languageId === id) view.dispatch({ effects: compartments.language.reconfigure(support) });
      },
      () => {
        // The grammar's chunk failed to load: the text stays plain (and the next mount tries again).
      },
    );
  };
  applyLanguage(config.language);

  return {
    view,
    configure(next) {
      const before = parts(config);
      const after = parts(next);
      const effects = (Object.keys(compartments) as (keyof typeof compartments)[]).flatMap((name) => {
        if (name === 'language') return [];
        const changed =
          (name === 'readOnly' && next.readOnly !== config.readOnly) ||
          (name === 'wrapping' && next.lineWrapping !== config.lineWrapping) ||
          (name === 'gutters' && next.lineNumbers !== config.lineNumbers) ||
          (name === 'tabs' && next.tabIndents !== config.tabIndents) ||
          (name === 'label' && next.label !== config.label) ||
          (name === 'completion' && next.completion !== config.completion) ||
          (name === 'hover' && next.hover !== config.hover) ||
          (name === 'keys' && (next.save !== config.save || next.definition !== config.definition)) ||
          (name === 'size' && next.fill !== config.fill);
        return changed && before[name] !== after[name] ? [compartments[name].reconfigure(after[name])] : [];
      });
      config = next;
      if (effects.length > 0) view.dispatch({ effects });
      applyLanguage(next.language);
    },
    setValue(value, key) {
      if (key !== documentKey && documentKey !== undefined) {
        documentKey = key;
        echoes.clear();
        const language = languageId;
        languageId = null;
        view.setState(stateFor(value));
        applyLanguage(language);
        return;
      }
      documentKey = key;
      // The owner handing back what the editor sent (maybe an older one, typing having gone on): nothing to apply.
      if (echoes.acknowledge(value)) return;
      echoes.clear();
      const change = minimalChange(view.state.doc.toString(), value);
      if (change === null) return;
      view.dispatch({ changes: change, annotations: external.of(true) });
    },
    setDiagnostics(diagnostics) {
      view.dispatch(setDiagnostics(view.state, toDiagnostics(view.state.doc, diagnostics)));
    },
    focus() {
      view.focus();
    },
    revealLine(line, column = 1) {
      const doc = view.state.doc;
      const target = doc.line(Math.min(Math.max(line, 1), doc.lines));
      const offset = target.from + Math.min(Math.max(column - 1, 0), target.length);
      view.dispatch({
        selection: EditorSelection.cursor(offset),
        effects: EditorView.scrollIntoView(offset, { y: 'center' }),
      });
      view.focus();
    },
    openSearch() {
      openSearchPanel(view);
    },
    destroy() {
      hoverAbort?.abort();
      view.destroy();
    },
  };
}
