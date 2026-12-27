/**
 * DiffView — two versions of a file compared, on CodeMirror's merge view (the props' JSDoc in ../../types.ts is the
 * API). This shell is light: the engine (./runtime.ts) is its own lazy chunk, loaded when the first diff mounts;
 * until then EngineFallback shows the changed text at the same metrics.
 *
 * The header row says which side is which (split: "Original" over the inline-start editor, "Changed" over the
 * other) and holds the layout switch (a SegmentedControl: side by side or unified) unless the caller controls the
 * layout without `onLayoutChange`. Uncontrolled, the layout starts `split`, or `unified` on compact layouts.
 *
 * Hunks: each of `hunks` gets a slot above its first changed line (a block widget the engine draws); a portal puts
 * the hunk's range and its HunkActions there (Accept/Reject while pending, or the decision in words). Keyboard: the
 * editors are read-only but focusable (arrows, Mod+F search); Tab moves on to the hunk controls in document order.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../adapters/strings.ts';
import type { DiffLayout, DiffViewProps, FileEditHunk } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { useLayoutClass } from '../../lib/layout-class.ts';
import { useLazyModule } from '../../lib/lazy-module.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { EngineFallback } from '../CodeEditor/EngineFallback.tsx';
import { firstChangedLine, hunkHeading, hunkRangeLabel } from '../DiffHunks/diff-lines.ts';
import { HunkActions } from '../HunkActions/HunkActions.tsx';
import type { DiffViewCallbacks, DiffViewController, HunkSlot } from './runtime.ts';
import styles from './DiffView.module.css';

const loadRuntime = () => import('./runtime.ts');

/** Lines an `auto` diff shows before it scrolls, unless `maxLines` says otherwise. */
const DEFAULT_MAX_LINES = 20;

function HunkSlotContent({
  hunk,
  onHunkDecision,
}: {
  readonly hunk: FileEditHunk;
  readonly onHunkDecision: DiffViewProps['onHunkDecision'];
}) {
  return (
    <div className={styles['slot']}>
      <span className={styles['range']}>{hunkHeading(hunk)}</span>
      <HunkActions
        hunkLabel={hunkRangeLabel(hunk)}
        decision={hunk.decision}
        {...(onHunkDecision === undefined
          ? {}
          : {
              onDecision: (decision: 'accepted' | 'rejected') => {
                onHunkDecision(hunk.index, decision);
              },
            })}
      />
    </div>
  );
}

export function DiffView({
  label,
  original,
  modified,
  language = null,
  layout,
  onLayoutChange,
  hunks,
  onHunkDecision,
  collapseUnchanged = true,
  lineWrapping = false,
  height = 'fill',
  maxLines = DEFAULT_MAX_LINES,
}: DiffViewProps) {
  const runtime = useLazyModule(loadRuntime);
  const compact = useLayoutClass() === 'compact';
  const [ownLayout, setOwnLayout] = useState<DiffLayout | null>(null);
  const shown: DiffLayout = layout ?? ownLayout ?? (compact ? 'unified' : 'split');
  const showSwitch = layout === undefined || onLayoutChange !== undefined;
  const changeLayout = (next: DiffLayout): void => {
    if (layout === undefined) setOwnLayout(next);
    onLayoutChange?.(next);
  };

  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<DiffViewController | null>(null);
  const [slots, setSlots] = useState<ReadonlyMap<number, HTMLElement>>(() => new Map());
  const callbacks = useRef<DiffViewCallbacks>({
    onSlot: (index, element) => {
      setSlots((previous) => {
        const next = new Map(previous);
        if (element === null) next.delete(index);
        else next.set(index, element);
        return next;
      });
    },
  });

  const originalLabel = t('ui.code.diff.sideLabel', { side: t('ui.code.diff.original'), label });
  const modifiedLabel =
    shown === 'split' ? t('ui.code.diff.sideLabel', { side: t('ui.code.diff.modified'), label }) : label;
  const ready = runtime.status === 'ready' ? runtime.module : null;
  const fill = height === 'fill';

  useEffect(() => {
    const element = host.current;
    if (ready === null || element === null) return undefined;
    const created = ready.createDiffView(
      element,
      {
        original,
        modified,
        layout: shown,
        collapseUnchanged,
        lineWrapping,
        originalLabel,
        modifiedLabel,
        fill,
      },
      callbacks,
    );
    controller.current = created;
    return () => {
      created.destroy();
      if (controller.current === created) controller.current = null;
      setSlots(new Map());
    };
  }, [ready, original, modified, shown, collapseUnchanged, lineWrapping, originalLabel, modifiedLabel, fill]);

  useEffect(() => {
    controller.current?.setLanguage(language);
  }, [language, ready, original, modified, shown, collapseUnchanged, lineWrapping, fill]);

  const hunkSlots = useMemo<readonly HunkSlot[]>(
    () => (hunks ?? []).map((hunk) => ({ index: hunk.index, line: firstChangedLine(hunk) })),
    [hunks],
  );
  // After the view's own effect (declared above), so a view built in this commit gets its slots at once.
  useEffect(() => {
    controller.current?.setSlots(hunkSlots);
  }, [hunkSlots, ready, original, modified, shown, collapseUnchanged, lineWrapping, fill]);

  const byIndex = useMemo(() => new Map((hunks ?? []).map((hunk) => [hunk.index, hunk])), [hunks]);
  // The `auto` height's line budget is data, handed to CSS through CSSOM (CSP-safe).
  const style = height === 'auto' ? ({ '--_code-max-lines': maxLines } as CSSProperties) : undefined;

  return (
    <div
      className={cx(styles['diff-view'], fill && styles['fill'])}
      data-ui="diff-view"
      data-layout-mode={shown}
      aria-busy={runtime.status === 'loading' ? true : undefined}
      {...(runtime.status === 'loading' ? LAZY_PENDING : {})}
      style={style}
    >
      {/* Split: "Original" over the inline-start editor, "Changed" (and the switch) over the other half. */}
      <div className={cx(styles['header'], shown === 'split' && styles['split'])}>
        {shown === 'split' ? (
          <span className={styles['side']} aria-hidden="true">
            {t('ui.code.diff.original')}
          </span>
        ) : null}
        <div className={styles['end']}>
          {shown === 'split' ? (
            <span className={styles['side']} aria-hidden="true">
              {t('ui.code.diff.modified')}
            </span>
          ) : null}
          {showSwitch ? (
            <SegmentedControl
              label={t('ui.code.diff.layout')}
              value={shown}
              options={[
                { value: 'split', label: t('ui.code.diff.split'), icon: 'splitView' },
                { value: 'unified', label: t('ui.code.diff.unified'), icon: 'unifiedView' },
              ]}
              onChange={changeLayout}
            />
          ) : null}
        </div>
      </div>
      <div ref={host} className={styles['host']} hidden={runtime.status !== 'ready'} />
      <EngineFallback state={runtime} text={modified} />
      {[...slots].map(([index, element]) => {
        const hunk = byIndex.get(index);
        return hunk === undefined
          ? null
          : createPortal(<HunkSlotContent hunk={hunk} onHunkDecision={onHunkDecision} />, element, String(index));
      })}
    </div>
  );
}
