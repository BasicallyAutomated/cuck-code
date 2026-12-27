/**
 * StatusBar — the workspace's status line: a group named by `label` along the foot of the workspace. Built-in items
 * come from their props, each only when given — at the start the branch and the problem counts, at the end the
 * cursor position, the language and the permission mode — then the caller's `items` on their side. An item with a
 * handler (`onBranch`, `onProblems`, …, an item's `onSelect`) is a button in the Tab order; the rest are text.
 * Terse visible text is read in full words ("Ln 12, Col 4" → "Line 12, column 4").
 *
 * On narrow screens the two sides wrap onto more lines rather than hiding anything (every item stays readable at
 * 200% text).
 */
import type { ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { StatusBarItem, StatusBarProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { PermissionModeBadge } from '../PermissionModeBadge/PermissionModeBadge.tsx';
import { StatusBarEntry } from './StatusBarEntry.tsx';
import styles from './StatusBar.module.css';

interface Entry {
  readonly item: StatusBarItem;
  readonly content?: ReactNode;
}

const handler = (onSelect: (() => void) | undefined) => (onSelect === undefined ? {} : { onSelect });

function problemsText(errors: number, warnings: number) {
  const errorText = t(`ui.code.chrome.status.errors.${pluralForm(errors)}`, { count: formatCount(errors) });
  const warningText = t(`ui.code.chrome.status.warnings.${pluralForm(warnings)}`, { count: formatCount(warnings) });
  return t('ui.code.chrome.status.problems', { errors: errorText, warnings: warningText });
}

function cursorItem({ line, column, selected }: { line: number; column: number; selected: number }): StatusBarItem {
  const values = { line: formatCount(line), column: formatCount(column), selected: formatCount(selected) };
  return selected > 0
    ? {
        id: 'cursor',
        label: t('ui.code.chrome.status.cursorSelected', values),
        description: t(`ui.code.chrome.status.cursorDescriptionSelected.${pluralForm(selected)}`, values),
        align: 'end',
      }
    : {
        id: 'cursor',
        label: t('ui.code.chrome.status.cursor', values),
        description: t('ui.code.chrome.status.cursorDescription', values),
        align: 'end',
      };
}

export function StatusBar({
  label,
  branch,
  onBranch,
  problems,
  onProblems,
  cursor,
  language,
  onLanguage,
  mode,
  modeLabel,
  onMode,
  items = [],
}: StatusBarProps) {
  const entries: Entry[] = [];
  if (branch !== undefined) {
    entries.push({
      item: {
        id: 'branch',
        icon: 'branch',
        label: branch ?? t('ui.code.chrome.status.noBranch'),
        ...(branch === null ? {} : { description: t('ui.code.chrome.status.branch', { branch }) }),
        ...handler(onBranch),
      },
    });
  }
  if (problems !== undefined) {
    entries.push({
      item: {
        id: 'problems',
        label: problemsText(problems.errors, problems.warnings),
        description: problemsText(problems.errors, problems.warnings),
        ...handler(onProblems),
      },
      content: (
        <span className={styles['counts']}>
          <span className={problems.errors > 0 ? styles['error-icon'] : styles['icon']}>
            <Icon name="error" size="sm" label={t('ui.code.chrome.status.errorsIcon')} />
          </span>
          <span className={styles['count']}>{formatCount(problems.errors)}</span>
          <span className={problems.warnings > 0 ? styles['warning-icon'] : styles['icon']}>
            <Icon name="warning" size="sm" label={t('ui.code.chrome.status.warningsIcon')} />
          </span>
          <span className={styles['count']}>{formatCount(problems.warnings)}</span>
        </span>
      ),
    });
  }
  if (cursor !== undefined && cursor !== null) entries.push({ item: cursorItem(cursor) });
  if (language !== undefined && language !== null) {
    entries.push({
      item: {
        id: 'language',
        label: language,
        description: t('ui.code.chrome.status.language', { language }),
        align: 'end',
        ...handler(onLanguage),
      },
    });
  }
  if (mode !== undefined) {
    const word = modeLabel ?? t(`ui.code.chrome.mode.${mode}`);
    entries.push({
      item: {
        id: 'mode',
        label: word,
        description: t('ui.code.chrome.status.mode', { mode: word }),
        align: 'end',
        ...handler(onMode),
      },
      content: <PermissionModeBadge mode={mode} />,
    });
  }
  for (const item of items) entries.push({ item });

  const side = (align: 'start' | 'end') =>
    entries
      .filter(({ item }) => (item.align ?? 'start') === align)
      .map(({ item, content }) => (
        <StatusBarEntry key={item.id} item={item}>
          {content}
        </StatusBarEntry>
      ));

  return (
    <div role="group" aria-label={label} className={styles['status-bar']} data-ui="status-bar">
      <div className={styles['side']}>{side('start')}</div>
      <div className={styles['side']}>{side('end')}</div>
    </div>
  );
}
