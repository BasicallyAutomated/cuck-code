/**
 * DocumentEditor — a markdown source field with a formatting toolbar, Edit / Split / Preview views, counts and a
 * save status line (the props' JSDoc in ../types.ts is the API). Library-only: the preview is the caller's
 * `renderPreview`, so packages/ui/src never imports the app's markdown pipeline.
 *
 *  - Formatting goes through the browser's editing commands when they work (`insertText`), so Undo takes a format
 *    back like any typing; where they do not (tests, old engines) the new value goes through `onChange`.
 *  - Shortcuts are matched with the app registry's chord rules (src/lib/keyboard.ts) on the field itself: they act
 *    on the text with focus, never globally, and yield to IME composition. A shortcut's result is announced; the
 *    toolbar's own buttons say what they did by the change in the text.
 *  - Views are tabs (APG): one panel at a time. Switching remounts the source field, so its selection is restored
 *    from the last one seen.
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import {
  useDeferredValue,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { t } from '../adapters/strings.ts';
import { matchesChord, parseChord, toAriaKeyShortcuts } from '../lib/keyboard.ts';
import type { DocumentEditorMode, DocumentEditorProps, IconName, ToolbarGroupSpec } from '../types.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { EditorStatusBar } from '../EditorStatusBar/EditorStatusBar.tsx';
import { cx } from '../lib/cx.ts';
import { useLayoutClass } from '../lib/layout-class.ts';
import { currentOs } from '../lib/os.ts';
import { useMergedRefs } from '../lib/refs.ts';
import { FieldLabel, FieldTextArea } from '../primitives/FieldBase.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import { ScrollArea } from '../ScrollArea/ScrollArea.tsx';
import { SplitPane } from '../SplitPane/SplitPane.tsx';
import { Toolbar } from '../Toolbar/Toolbar.tsx';
import { applyEdit, FORMAT_SHORTCUTS, formatEdit, type FormatCommand } from './format.ts';
import styles from './DocumentEditor.module.css';

const ICONS: Readonly<Record<FormatCommand, IconName>> = {
  bold: 'bold',
  italic: 'italic',
  strikethrough: 'strikethrough',
  heading: 'heading',
  list: 'list',
  orderedList: 'listOrdered',
  quote: 'quote',
  code: 'code',
  link: 'link',
};

const GROUPS = [
  { id: 'text', commands: ['bold', 'italic', 'strikethrough'] },
  { id: 'blocks', commands: ['heading', 'list', 'orderedList', 'quote'] },
  { id: 'insert', commands: ['code', 'link'] },
] as const satisfies readonly { id: string; commands: readonly FormatCommand[] }[];

const MODES = ['edit', 'split', 'preview'] as const satisfies readonly DocumentEditorMode[];

const formatLabel = (command: FormatCommand) => t(`ui.documentEditor.format.${command}`);

interface Selection {
  readonly start: number;
  readonly end: number;
}

/**
 * Replaces `[from, to)` through the browser's editing commands, so the change joins the undo history. Returns
 * false when the engine did not apply it (the caller then sets the value itself).
 */
function insertNatively(field: HTMLTextAreaElement, from: number, to: number, text: string): boolean {
  const expected = field.value.slice(0, from) + text + field.value.slice(to);
  field.setSelectionRange(from, to);
  let done: boolean;
  try {
    // `execCommand('insertText')` is the only way to edit a textarea that keeps the browser's undo history (Ctrl+Z
    // takes a format back); every engine still ships it, and the fallback covers an engine without it.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- reason: no successor API keeps the undo history
    done = text === '' ? document.execCommand('delete') : document.execCommand('insertText', false, text);
  } catch {
    done = false;
  }
  return done && field.value === expected;
}

export function DocumentEditor({
  label,
  value,
  onChange,
  renderPreview,
  mode: modeProp,
  defaultMode = 'edit',
  onModeChange,
  saveState,
  onRetrySave,
  readOnly = false,
  toolbar = true,
  actions,
  placeholder,
  ref,
}: DocumentEditorProps) {
  const announce = useAnnounce();
  const layout = useLayoutClass();
  const compact = layout === 'compact';
  const fieldId = useId();
  const field = useRef<HTMLTextAreaElement | null>(null);
  const fieldRef = useMergedRefs(ref, field);
  const selectionRef = useRef<Selection>({ start: 0, end: 0 });
  /** A selection to set once `value` (changed through onChange) has rendered. */
  const pending = useRef<Selection | null>(null);

  const [ownMode, setOwnMode] = useState<DocumentEditorMode>(defaultMode);
  const mode = modeProp ?? ownMode;
  const hasPreview = renderPreview !== undefined;
  const shown: DocumentEditorMode = !hasPreview ? 'edit' : compact && mode === 'split' ? 'edit' : mode;
  const setMode = (next: DocumentEditorMode): void => {
    setOwnMode(next);
    onModeChange?.(next);
  };

  const os = currentOs();
  const shortcuts = useMemo(
    () =>
      Object.entries(FORMAT_SHORTCUTS).map(([command, chord]) => ({
        command: command as FormatCommand,
        chord: parseChord(chord, os),
        aria: toAriaKeyShortcuts([chord], os),
      })),
    [os],
  );
  const allShortcuts = useMemo(() => toAriaKeyShortcuts(Object.values(FORMAT_SHORTCUTS), os), [os]);

  useLayoutEffect(() => {
    const target = pending.current;
    if (target === null || field.current === null) return;
    pending.current = null;
    field.current.setSelectionRange(target.start, target.end);
  }, [value]);

  const run = (command: FormatCommand, via: 'keyboard' | 'toolbar'): void => {
    const element = field.current;
    if (element === null || readOnly) return;
    const before = element.value;
    const edit = formatEdit(command, before, element.selectionStart, element.selectionEnd, {
      linkText: t('ui.documentEditor.linkText'),
      linkUrl: t('ui.documentEditor.linkUrl'),
    });
    element.focus();
    if (insertNatively(element, edit.from, edit.to, edit.insert)) {
      element.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    } else {
      pending.current = { start: edit.selectionStart, end: edit.selectionEnd };
      onChange(applyEdit(before, edit));
    }
    selectionRef.current = { start: edit.selectionStart, end: edit.selectionEnd };
    if (via === 'keyboard') {
      const format = formatLabel(command);
      announce(edit.applied ? t('ui.documentEditor.applied', { format }) : t('ui.documentEditor.removed', { format }));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (readOnly || event.nativeEvent.isComposing || event.repeat) return;
    const hit = shortcuts.find(({ chord }) => matchesChord(chord, event.nativeEvent));
    if (hit === undefined) return;
    event.preventDefault();
    run(hit.command, 'keyboard');
  };

  const groups: readonly ToolbarGroupSpec[] = GROUPS.map((group) => ({
    id: group.id,
    label: t(`ui.documentEditor.group.${group.id}`),
    items: group.commands.map((command) => {
      const aria = shortcuts.find((shortcut) => shortcut.command === command)?.aria;
      return {
        id: command,
        label: formatLabel(command),
        icon: ICONS[command],
        onClick: () => {
          run(command, 'toolbar');
        },
        ...(aria === undefined ? {} : { shortcut: aria }),
      };
    }),
  }));

  const source = (
    <div className={styles['source']}>
      {toolbar && !readOnly ? <Toolbar label={t('ui.documentEditor.toolbar')} groups={groups} /> : null}
      <FieldLabel htmlFor={fieldId} className={hidden['visually-hidden']}>
        {label}
      </FieldLabel>
      <SourceField
        id={fieldId}
        ref={fieldRef}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        readOnly={readOnly}
        placeholder={placeholder}
        ariaKeyShortcuts={readOnly ? undefined : allShortcuts}
        selectionRef={selectionRef}
      />
    </div>
  );

  return (
    <div className={styles['editor']} data-ui="document-editor" role="group" aria-label={label}>
      {renderPreview === undefined ? (
        <div className={styles['body']}>{source}</div>
      ) : (
        <BaseTabs.Root
          value={shown}
          onValueChange={(next: unknown) => {
            const picked = MODES.find((candidate) => candidate === next);
            if (picked !== undefined) setMode(picked);
          }}
          className={styles['body']}
        >
          <BaseTabs.List aria-label={t('ui.documentEditor.modes')} activateOnFocus className={styles['tabs']}>
            {(compact ? (['edit', 'preview'] as const) : (['edit', 'split', 'preview'] as const)).map((tab) => (
              <BaseTabs.Tab
                key={tab}
                value={tab}
                render={<Pressable appearance="tab" data-ui="tab" className={styles['tab']} />}
              >
                {t(`ui.documentEditor.mode.${tab}`)}
              </BaseTabs.Tab>
            ))}
          </BaseTabs.List>
          <BaseTabs.Panel value="edit" className={styles['panel']}>
            {shown === 'edit' ? source : null}
          </BaseTabs.Panel>
          {compact ? null : (
            <BaseTabs.Panel value="split" className={styles['panel']}>
              {shown === 'split' ? (
                <SplitPane
                  label={t('ui.documentEditor.resize')}
                  primary={<div className={styles['split-source']}>{source}</div>}
                  secondary={<Preview markdown={value} render={renderPreview} split />}
                  min="25%"
                  max="75%"
                />
              ) : null}
            </BaseTabs.Panel>
          )}
          <BaseTabs.Panel value="preview" className={styles['panel']}>
            {shown === 'preview' ? <Preview markdown={value} render={renderPreview} /> : null}
          </BaseTabs.Panel>
        </BaseTabs.Root>
      )}
      <EditorStatusBar
        text={value}
        {...(saveState === undefined ? {} : { saveState })}
        {...(onRetrySave === undefined ? {} : { onRetry: onRetrySave })}
        actions={actions}
      />
    </div>
  );
}

interface SourceFieldProps {
  readonly id: string;
  readonly ref: (element: HTMLTextAreaElement | null) => void;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly readOnly: boolean;
  readonly placeholder: string | undefined;
  readonly ariaKeyShortcuts: string | undefined;
  readonly selectionRef: RefObject<Selection>;
}

/** The source textarea. A remount (view switch) puts back the selection it last had, without taking focus. */
function SourceField({
  id,
  ref,
  value,
  onChange,
  onKeyDown,
  readOnly,
  placeholder,
  ariaKeyShortcuts,
  selectionRef,
}: SourceFieldProps) {
  const element = useRef<HTMLTextAreaElement | null>(null);
  const merged = useMergedRefs(ref, element);
  useLayoutEffect(() => {
    const { start, end } = selectionRef.current;
    element.current?.setSelectionRange(Math.min(start, value.length), Math.min(end, value.length));
    // Only on mount: later selections are the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reason: restores the remembered selection once, on mount
  }, []);
  const remember = (): void => {
    const target = element.current;
    if (target !== null) selectionRef.current = { start: target.selectionStart, end: target.selectionEnd };
  };
  return (
    <FieldTextArea
      id={id}
      ref={merged}
      value={value}
      readOnly={readOnly}
      placeholder={placeholder}
      aria-keyshortcuts={ariaKeyShortcuts}
      spellCheck
      className={styles['field']}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={onKeyDown}
      onSelect={remember}
    />
  );
}

/** The preview pane: a named, keyboard-scrollable region drawing the deferred source (typing never waits on it). */
function Preview({
  markdown,
  render,
  split = false,
}: {
  readonly markdown: string;
  readonly render: (markdown: string) => ReactNode;
  readonly split?: boolean;
}) {
  const deferred = useDeferredValue(markdown);
  return (
    <div className={cx(styles['preview-pane'], split && styles['split-preview'])}>
      <ScrollArea focusable label={t('ui.documentEditor.preview')}>
        <div className={styles['preview']}>{render(deferred)}</div>
      </ScrollArea>
    </div>
  );
}
