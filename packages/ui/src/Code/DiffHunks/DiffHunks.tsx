/**
 * DiffHunks — an edit as its unified-diff hunks, engine-free: a list named by `label`, one item per hunk with its
 * line range as a heading (and HunkActions with `onHunkDecision`, its Reject asking for a note with `askNote`, or its
 * decision word for a FileEditHunk), then its lines in the code face — a `+` or `−` mark and the brand's addition
 * or deletion wash, the kind also in words for assistive technology. A hunk's lines scroll sideways in a keyboard-scrollable region; a long hunk shows its first
 * `collapsedLines` lines, then "Show N more lines".
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DiffHunk, FileEditHunk } from '../../contract/app-contract.generated.ts';
import type { DiffHunksProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { cx } from '../../lib/cx.ts';
import { ScrollBase } from '../../primitives/ScrollBase.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import { HunkActions } from '../HunkActions/HunkActions.tsx';
import { hunkHeading, hunkRangeLabel, parseDiffLine } from './diff-lines.ts';
import styles from './DiffHunks.module.css';

/** Lines of one hunk shown before its "Show more", unless the caller says. */
const DEFAULT_COLLAPSED_LINES = 12;

const isEditHunk = (hunk: DiffHunk | FileEditHunk): hunk is FileEditHunk => 'decision' in hunk;

const MARKS = { added: '+', removed: '−', context: ' ' } as const;

function Hunk({
  hunk,
  position,
  collapsedLines,
  onHunkDecision,
  askNote,
  disabled,
}: {
  readonly hunk: DiffHunk | FileEditHunk;
  readonly position: number;
  readonly collapsedLines: number;
  readonly onHunkDecision: DiffHunksProps['onHunkDecision'];
  readonly askNote: boolean;
  readonly disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const heading = hunkHeading(hunk);
  const lines = hunk.lines.map(parseDiffLine);
  const step = Math.max(1, collapsedLines);
  const hidden = expanded ? 0 : Math.max(0, lines.length - step);
  const shown = hidden > 0 ? lines.slice(0, step) : lines;
  const edit = isEditHunk(hunk) ? hunk : null;
  const index = edit?.index ?? position;
  return (
    <li className={styles['hunk']} data-decision={edit?.decision}>
      <div className={styles['head']}>
        <span className={styles['range']}>{heading}</span>
        {edit === null ? null : (
          <HunkActions
            hunkLabel={hunkRangeLabel(hunk)}
            decision={edit.decision}
            disabled={disabled}
            askNote={askNote}
            {...(onHunkDecision === undefined
              ? {}
              : {
                  onDecision: (decision: 'accepted' | 'rejected', note?: string) => {
                    if (note === undefined) onHunkDecision(index, decision);
                    else onHunkDecision(index, decision, note);
                  },
                })}
          />
        )}
      </div>
      <ScrollBase regionLabel={heading} className={styles['scroller']}>
        <div className={styles['lines']}>
          {shown.map((line, at) => (
            // Lines have no identity beyond their place in an immutable hunk (which never reorders).
            <div key={at} className={cx(styles['line'], styles[line.kind])}>
              <span className={styles['mark']} aria-hidden="true">
                {MARKS[line.kind]}
              </span>
              {line.kind === 'context' ? null : (
                <VisuallyHidden>
                  {line.kind === 'added' ? t('ui.code.diff.lineAdded') : t('ui.code.diff.lineRemoved')}
                </VisuallyHidden>
              )}
              <span className={styles['text']}>{line.text === '' ? '\u200b' : line.text}</span>
            </div>
          ))}
        </div>
      </ScrollBase>
      {lines.length > step ? (
        <div className={styles['more']}>
          <Button
            size="sm"
            variant="ghost"
            icon={hidden > 0 ? 'chevronDown' : 'chevronUp'}
            onClick={() => {
              setExpanded(hidden > 0);
            }}
          >
            {hidden > 0
              ? t(`ui.code.diff.showMore.${pluralForm(hidden)}`, { count: formatCount(hidden) })
              : t('ui.code.diff.showLess')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function DiffHunks({
  label,
  hunks,
  onHunkDecision,
  askNote = false,
  disabled = false,
  collapsedLines = DEFAULT_COLLAPSED_LINES,
}: DiffHunksProps) {
  if (hunks.length === 0) {
    return (
      <p className={styles['empty']} data-ui="diff-hunks">
        {t('ui.code.diff.noChanges')}
      </p>
    );
  }
  return (
    <ol className={styles['diff-hunks']} aria-label={label} data-ui="diff-hunks">
      {hunks.map((hunk, position) => (
        <Hunk
          key={`${String(hunk.oldStart)}:${String(hunk.newStart)}`}
          hunk={hunk}
          position={position}
          collapsedLines={collapsedLines}
          onHunkDecision={onHunkDecision}
          askNote={askNote}
          disabled={disabled}
        />
      ))}
    </ol>
  );
}
