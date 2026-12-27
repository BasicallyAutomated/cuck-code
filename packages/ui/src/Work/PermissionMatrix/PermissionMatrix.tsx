/**
 * PermissionMatrix — permissions (rows, grouped; each named by a PermissionLabel) × roles (columns): a check and words
 * per cell, or a checkbox for the editable roles (PermissionMatrixProps). The editable cells are a keyboard grid:
 * arrows move between them, Home / End jump within the row, Space toggles. Scrolls sideways inside its named region.
 */
import { useId, type KeyboardEvent } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { PermissionMatrixProps, PermissionSpec } from '../../types.ts';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { ScrollArea } from '../../ScrollArea/ScrollArea.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import { PermissionLabel } from '../PermissionLabel/PermissionLabel.tsx';
import styles from './PermissionMatrix.module.css';

const CELL = 'data-permission-cell';
const MOVES: Readonly<Record<string, readonly [row: number, column: number] | 'start' | 'end'>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  Home: 'start',
  End: 'end',
};

/** The checkbox of the cell at (row, column) inside `root`, if that cell is editable and enabled. */
function cellControl(root: HTMLElement, row: number, column: number): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[${CELL}="${String(row)}:${String(column)}"] [role="checkbox"]:enabled`);
}

/** Moves focus from the focused cell in the key's direction to the next editable cell (the keyboard grid). */
function moveInGrid(event: KeyboardEvent<HTMLTableElement>, rows: number, columns: number): void {
  const move = MOVES[event.key];
  if (move === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  const cell = (event.target as HTMLElement).closest<HTMLElement>(`[${CELL}]`);
  const [row = -1, column = -1] = (cell?.getAttribute(CELL) ?? '').split(':').map(Number);
  if (cell === null || row < 0 || column < 0) return;
  const root = event.currentTarget;
  let target: HTMLElement | null = null;
  if (move === 'start' || move === 'end') {
    const order = Array.from({ length: columns }, (_, index) => index);
    for (const each of move === 'start' ? order : order.reverse()) {
      target = cellControl(root, row, each);
      if (target !== null) break;
    }
  } else {
    const [dRow, dColumn] = move;
    for (let r = row + dRow, c = column + dColumn; r >= 0 && r < rows && c >= 0 && c < columns;) {
      target = cellControl(root, r, c);
      if (target !== null) break;
      r += dRow;
      c += dColumn;
    }
  }
  event.preventDefault();
  target?.focus();
}

export function PermissionMatrix({
  label,
  roles,
  groups,
  onToggle,
  isEditable,
  isLocked,
  details = true,
}: PermissionMatrixProps) {
  const id = useId();
  const labels = new Map<string, CopyText>(
    groups.flatMap((group) => group.permissions.map((permission) => [permission.id, permission.label] as const)),
  );
  const needsOf = (permission: PermissionSpec): CopyText[] =>
    (permission.requires ?? []).flatMap((required) => {
      const name = labels.get(required);
      return name === undefined ? [] : [name];
    });
  const editableRoles = new Set(
    onToggle === undefined ? [] : roles.filter((role) => isEditable?.(role.id) ?? false).map((role) => role.id),
  );
  // Each group's first row in the grid (rows count across groups, for the keyboard).
  const firstRows = groups.map((_, index) =>
    groups.slice(0, index).reduce((sum, group) => sum + group.permissions.length, 0),
  );
  const rowCount = groups.reduce((sum, group) => sum + group.permissions.length, 0);
  return (
    // ScrollArea: a named, focusable region, so keyboard users can scroll a matrix wider than the panel.
    <div className={styles['permission-matrix']} data-ui="permission-matrix">
      <ScrollArea label={label} focusable orientation="horizontal">
        <table
          className={styles['table']}
          {...(editableRoles.size === 0
            ? {}
            : {
                onKeyDown: (event: KeyboardEvent<HTMLTableElement>) => {
                  moveInGrid(event, rowCount, roles.length);
                },
              })}
        >
          <thead>
            <tr>
              <th scope="col" className={styles['corner']}>
                {t('ui.work.permissions.permission')}
              </th>
              {roles.map((role) => (
                <th key={role.id} scope="col" className={styles['role']}>
                  {role.name}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group, groupIndex) => (
            <tbody key={group.id}>
              <tr>
                <th scope="colgroup" colSpan={roles.length + 1} className={styles['group']}>
                  {group.label}
                </th>
              </tr>
              {group.permissions.map((permission, index) => {
                const rowIndex = (firstRows[groupIndex] ?? 0) + index;
                const nameId = `${id}-${permission.id}`;
                return (
                  <tr key={permission.id}>
                    <th scope="row" className={styles['permission']}>
                      <PermissionLabel
                        id={nameId}
                        label={permission.label}
                        {...(details && permission.description !== undefined
                          ? { description: permission.description }
                          : {})}
                        {...(details ? { needs: needsOf(permission) } : {})}
                      />
                    </th>
                    {roles.map((role, column) => {
                      const granted = role.granted.includes(permission.id);
                      const editable = onToggle !== undefined && editableRoles.has(role.id);
                      return (
                        <td
                          key={role.id}
                          className={styles['cell']}
                          {...(editable ? { [CELL]: `${String(rowIndex)}:${String(column)}` } : {})}
                        >
                          {editable ? (
                            <span className={styles['control']}>
                              <Checkbox
                                hideLabel
                                label={t('ui.work.permissions.toggle', {
                                  role: role.name,
                                  permission: permission.label,
                                })}
                                checked={granted}
                                disabled={isLocked?.(role.id, permission.id) ?? false}
                                onChange={(checked) => {
                                  onToggle(role.id, permission.id, checked);
                                }}
                              />
                            </span>
                          ) : (
                            <>
                              {granted ? (
                                <Icon name="check" size="sm" />
                              ) : (
                                <span className={styles['none']} aria-hidden="true" />
                              )}
                              <VisuallyHidden>
                                {granted ? t('ui.work.permissions.allowed') : t('ui.work.permissions.notAllowed')}
                              </VisuallyHidden>
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </ScrollArea>
    </div>
  );
}
