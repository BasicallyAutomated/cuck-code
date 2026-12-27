/**
 * Terminal — xterm.js fed by the caller (the props' JSDoc in ../../types.ts is the API). This file is the light shell
 * the barrel exports: it reserves the terminal's box, loads the engine chunk (./runtime.ts) on first mount, and wires
 * the props to it. Until the engine is there it shows a fallback of the same size; output written meanwhile (the
 * source, the handle) is buffered and written once it starts, after `initialOutput`.
 *
 * Keyboard: focus enters the terminal like a text field (Tab reaches it; inside, every key goes to the program, Tab
 * included, as in any terminal), or through the handle's `focus()` (asked before the engine loads, it applies once it
 * does). Shift+Tab is not captured by xterm, so focus can always leave backwards; screen-reader users get the
 * accessible buffer (`screenReaderMode`). Copy: Ctrl+Shift+C (Cmd+C); paste: Ctrl+V or Ctrl+Shift+V (Cmd+V).
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { t } from '../../adapters/strings.ts';
import type { TerminalHandle, TerminalProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { useLazyModule } from '../../lib/lazy-module.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import { Skeleton } from '../../Skeleton/Skeleton.tsx';
import { useUiHost } from '../../UiProvider/host.ts';
import type { TerminalEngine } from './runtime.ts';
import styles from './Terminal.module.css';

/** The engine's chunk (module-level: useLazyModule caches by loader). */
const loadRuntime = () => import('./runtime.ts');

const DEFAULT_SCROLLBACK = 5000;
const DEFAULT_ROWS = 12;

export function Terminal({
  label,
  source,
  initialOutput,
  onInput,
  onResize,
  screenReaderMode = true,
  scrollback = DEFAULT_SCROLLBACK,
  height = 'fill',
  rows = DEFAULT_ROWS,
  ref,
}: TerminalProps) {
  const runtime = useLazyModule(loadRuntime);
  const host = useUiHost();
  const announce = useAnnounce();
  const screen = useRef<HTMLDivElement>(null);
  const engine = useRef<TerminalEngine | null>(null);
  /** Output that arrived before the engine started. */
  const pending = useRef<string[]>([]);
  const readOnly = onInput === undefined;

  // The latest callbacks, for the engine's listeners (they are attached once).
  const latest = useRef({ onInput, onResize });
  useLayoutEffect(() => {
    latest.current = { onInput, onResize };
  });

  const write = useCallback((data: string) => {
    if (engine.current === null) pending.current.push(data);
    else engine.current.write(data);
  }, []);

  /** Copies through the platform clipboard; must start inside the key or click handler (user activation). */
  const copy = useCallback(
    (text: string): Promise<boolean> =>
      host.copyText(text).then((copied) => {
        announce(copied ? t('ui.code.terminal.copied') : t('ui.code.terminal.copyFailed'));
        return copied;
      }),
    [host, announce],
  );

  const module = runtime.status === 'ready' ? runtime.module : null;
  // The engine lives as long as this mount (and this chunk); prop changes go through `update`.
  const initial = useRef({ initialOutput, label, readOnly, screenReaderMode, scrollback });
  /** `focus()` asked before the engine started: it focuses once it does. */
  const focusWanted = useRef(false);
  useEffect(() => {
    const element = screen.current;
    if (module === null || element === null) return undefined;
    const options = initial.current;
    const created = module.createTerminalEngine(element, {
      label: options.label,
      tooMuchOutput: t('ui.code.terminal.tooMuchOutput'),
      readOnly: options.readOnly,
      screenReaderMode: options.screenReaderMode,
      scrollback: options.scrollback,
      onInput: (data) => latest.current.onInput?.(data),
      onResize: (size) => latest.current.onResize?.(size),
      onLink: (url) => {
        void host.openExternal(url);
      },
      onCopy: (text) => {
        void copy(text);
      },
    });
    if (options.initialOutput !== undefined && options.initialOutput !== '') created.write(options.initialOutput);
    for (const data of pending.current) created.write(data);
    pending.current = [];
    engine.current = created;
    if (focusWanted.current) {
      focusWanted.current = false;
      created.focus();
    }
    return () => {
      engine.current = null;
      created.dispose();
    };
  }, [module, host, copy]);

  useEffect(() => {
    engine.current?.update({ label, readOnly, screenReaderMode, scrollback });
  }, [module, label, readOnly, screenReaderMode, scrollback]);

  useEffect(() => source?.subscribe(write), [source, write]);

  useImperativeHandle(
    ref,
    (): TerminalHandle => ({
      write,
      clear: () => {
        if (engine.current === null) pending.current = [];
        else engine.current.clear();
      },
      focus: () => {
        if (engine.current === null) focusWanted.current = true;
        else engine.current.focus();
      },
      copySelection: () => {
        const text = engine.current?.selection() ?? '';
        return text === '' ? Promise.resolve(false) : copy(text);
      },
    }),
    [write, copy],
  );

  // The row count is data (a number) passed to CSS through CSSOM (CSP-safe).
  const style = height === 'rows' ? ({ '--_rows': Math.max(1, rows) } as CSSProperties) : undefined;
  return (
    <div
      className={cx(styles['terminal'], height === 'rows' ? styles['rows'] : styles['fill'])}
      style={style}
      data-ui="terminal"
      role="group"
      aria-label={label}
      aria-busy={runtime.status === 'loading' ? true : undefined}
      {...(runtime.status === 'loading' ? LAZY_PENDING : {})}
    >
      {runtime.status === 'error' ? (
        <div role="alert" className={styles['failed']}>
          <Icon name="error" size="sm" />
          <span>{t('ui.code.terminal.loadFailed')}</span>
          <Button variant="ghost" size="sm" icon="regenerate" onClick={runtime.retry}>
            {t('errors.retry')}
          </Button>
        </div>
      ) : (
        <>
          {runtime.status === 'loading' ? (
            <div className={styles['fallback']}>
              <Skeleton shape="text" lines={3} />
            </div>
          ) : null}
          <div ref={screen} className={styles['screen']} />
        </>
      )}
    </div>
  );
}
