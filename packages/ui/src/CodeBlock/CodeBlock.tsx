/**
 * CodeBlock — highlighted code (children: `syn-*` spans from the markdown adapter) in a named,
 * keyboard-scrollable region ("TypeScript code"), with:
 *  - Copy: copies the raw `code` (the library's copy behaviour, ../lib/use-copy-feedback.ts): shows a check and
 *    announces the result once;
 *  - stepwise "Show more": long blocks start at `collapsedLines` and grow by a fixed step per press;
 *    `expandedSteps` / `onExpandedStepsChange` persist the expansion across virtualization unmounts.
 * Truncation is visual (max block size); the full code stays in the DOM for assistive technology and copy.
 */
import { useState, type CSSProperties } from 'react';
import { t } from '../adapters/strings.ts';
import type { CodeBlockProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { formatCount, pluralForm } from '../lib/count.ts';
import { cx } from '../lib/cx.ts';
import { useCopyFeedback } from '../lib/use-copy-feedback.ts';
import { ScrollBase } from '../primitives/ScrollBase.tsx';
import styles from './CodeBlock.module.css';

/** Lines shown before the first "Show more" when the caller does not say. */
export const DEFAULT_COLLAPSED_LINES = 24;
function lineCount(code: string): number {
  const trimmed = code.endsWith('\n') ? code.slice(0, -1) : code;
  return trimmed === '' ? 1 : trimmed.split('\n').length;
}

export function CodeBlock({
  language,
  code,
  children,
  collapsedLines = DEFAULT_COLLAPSED_LINES,
  expandedSteps,
  onExpandedStepsChange,
  touch = false,
}: CodeBlockProps) {
  const [localSteps, setLocalSteps] = useState(0);
  const { state: copyState, copy: copyValue } = useCopyFeedback({
    copied: t('ui.codeBlock.copied'),
    failed: t('ui.codeBlock.copyFailed'),
  });

  const steps = expandedSteps ?? localSteps;
  const total = lineCount(code);
  const step = Math.max(1, collapsedLines);
  const visible = Math.min(total, step * (steps + 1));
  const collapsible = total > step;
  const collapsed = visible < total;

  const setSteps = (next: number): void => {
    if (expandedSteps === undefined) setLocalSteps(next);
    onExpandedStepsChange?.(next);
  };

  const copy = (): void => {
    copyValue(code);
  };

  const hidden = total - visible;
  const hiddenLabel =
    pluralForm(hidden) === 'one'
      ? t('ui.codeBlock.hiddenLines.one', { count: formatCount(hidden) })
      : t('ui.codeBlock.hiddenLines.other', { count: formatCount(hidden) });
  const regionLabel =
    language === undefined || language === '' ? t('ui.codeBlock.regionPlain') : t('ui.codeBlock.region', { language });
  // The visible line budget is data (a count), passed to CSS through CSSOM (CSP-safe).
  const style = collapsed ? ({ '--_visible-lines': visible } as CSSProperties) : undefined;

  return (
    <div className={styles['code-block']} data-ui="code-block">
      <div className={styles['toolbar']}>
        <span className={styles['language']} aria-hidden="true">
          {language}
        </span>
        <IconButton
          icon={copyState === 'copied' ? 'check' : 'copy'}
          label={
            copyState === 'copied'
              ? t('ui.codeBlock.copied')
              : copyState === 'failed'
                ? t('ui.codeBlock.copyFailed')
                : t('ui.codeBlock.copy')
          }
          size="sm"
          touch={touch}
          onClick={copy}
        />
      </div>
      <ScrollBase
        regionLabel={regionLabel}
        style={style}
        className={cx(styles['scroller'], collapsed && styles['collapsed'])}
      >
        <pre className={styles['pre']}>
          <code>{children}</code>
        </pre>
      </ScrollBase>
      {collapsible ? (
        <div className={styles['footer']}>
          <Button
            touch={touch}
            variant="ghost"
            size="sm"
            icon={collapsed ? 'chevronDown' : 'chevronUp'}
            onClick={() => {
              setSteps(collapsed ? steps + 1 : 0);
            }}
          >
            {collapsed ? t('ui.codeBlock.showMore') : t('ui.codeBlock.showLess')}
          </Button>
          {collapsed ? <span className={styles['hidden-count']}>{hiddenLabel}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
