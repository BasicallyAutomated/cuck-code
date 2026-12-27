/**
 * CodeEditor — CodeMirror 6 in the brand's look (the props' JSDoc in ../../types.ts is the API). This shell is light:
 * the engine (./runtime.ts, with the theme and the extensions) is its own lazy chunk, loaded when the first editor
 * mounts; until then EngineFallback shows the text at the same metrics. Props reach the engine through one
 * controller: options reconfigure their own compartment, `value` / `documentKey` sync the document, and the
 * callbacks are read through a ref (a new handler never rebuilds the editor).
 */
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { CodeEditorProps } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { useLazyModule } from '../../lib/lazy-module.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import { EngineFallback } from './EngineFallback.tsx';
import type { CodeEditorCallbacks, CodeEditorConfig, CodeEditorController } from './runtime.ts';
import styles from './CodeEditor.module.css';

const loadRuntime = () => import('./runtime.ts');

/** Lines an `auto` editor shows before it scrolls, unless `maxLines` says otherwise. */
const DEFAULT_MAX_LINES = 20;

export function CodeEditor({
  label,
  value,
  onChange,
  documentKey,
  language = null,
  readOnly = false,
  lineWrapping = false,
  lineNumbers = true,
  tabIndents = true,
  diagnostics,
  onComplete,
  onHover,
  onDefinition,
  onCursorChange,
  onSave,
  height = 'fill',
  maxLines = DEFAULT_MAX_LINES,
  collab,
  ref,
}: CodeEditorProps) {
  const runtime = useLazyModule(loadRuntime);
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<CodeEditorController | null>(null);
  const callbacks = useRef<CodeEditorCallbacks>({});
  useLayoutEffect(() => {
    callbacks.current = { onChange, onComplete, onHover, onDefinition, onCursorChange, onSave };
  });

  const config = useMemo<CodeEditorConfig>(
    () => ({
      label,
      language,
      readOnly,
      lineWrapping,
      lineNumbers,
      tabIndents,
      completion: onComplete !== undefined,
      hover: onHover !== undefined,
      definition: onDefinition !== undefined,
      save: onSave !== undefined,
      fill: height === 'fill',
    }),
    [
      label,
      language,
      readOnly,
      lineWrapping,
      lineNumbers,
      tabIndents,
      onComplete,
      onHover,
      onDefinition,
      onSave,
      height,
    ],
  );
  const collabRef = useRef(collab);
  useLayoutEffect(() => {
    collabRef.current = collab;
  });
  /** What the engine is created with (read once, when it has loaded). */
  const latest = useRef({ value, config, documentKey });
  useLayoutEffect(() => {
    latest.current = { value, config, documentKey };
  });

  const ready = runtime.status === 'ready' ? runtime.module : null;
  useEffect(() => {
    if (ready === null || host.current === null) return undefined;
    const created = ready.createCodeEditor(
      host.current,
      { value: latest.current.value, config: latest.current.config },
      callbacks,
    );
    created.setValue(latest.current.value, latest.current.documentKey);
    controller.current = created;
    // Editing with other people (A4g.10): the shared copy drives the document from here on (./collab.ts).
    const detach = collabRef.current?.attach(created.view);
    return () => {
      detach?.();
      created.destroy();
      if (controller.current === created) controller.current = null;
    };
  }, [ready]);

  useEffect(() => {
    controller.current?.configure(config);
  }, [config, ready]);
  useEffect(() => {
    // With a shared copy attached it is the document: `value` is only the fallback text before it loads.
    if (collabRef.current === undefined) controller.current?.setValue(value, documentKey);
  }, [value, documentKey, ready]);
  useEffect(() => {
    controller.current?.setDiagnostics(diagnostics ?? []);
  }, [diagnostics, documentKey, ready]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => controller.current?.focus(),
      revealLine: (line, column) => controller.current?.revealLine(line, column),
      openSearch: () => controller.current?.openSearch(),
    }),
    [],
  );

  // The `auto` height's line budget is data, handed to CSS through CSSOM (CSP-safe).
  const style = height === 'auto' ? ({ '--_code-max-lines': maxLines } as CSSProperties) : undefined;
  return (
    <div
      className={cx(styles['code-editor'], height === 'fill' && styles['fill'])}
      data-ui="code-editor"
      aria-busy={runtime.status === 'loading' ? true : undefined}
      {...(runtime.status === 'loading' ? LAZY_PENDING : {})}
      style={style}
    >
      <div ref={host} className={styles['host']} hidden={runtime.status !== 'ready'} />
      <EngineFallback state={runtime} text={value} />
    </div>
  );
}
