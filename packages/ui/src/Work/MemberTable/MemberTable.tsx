/**
 * MemberTable — members in a DataTable: PersonCell, role (an inline Select where allowed), joined, last active,
 * then the caller's columns and a More menu per row (MemberTableProps).
 */
import { useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DataTableColumn, MemberColumn, MemberRow, MemberTableProps } from '../../types.ts';
import { DataTable } from '../../DataTable/DataTable.tsx';
import { Menu } from '../../Menu/Menu.tsx';
import { Select } from '../../Select/Select.tsx';
import { PersonCell } from '../PersonCell/PersonCell.tsx';
import { formatInstant } from '../../lib/instant-format.ts';
import styles from './MemberTable.module.css';

const ALL_COLUMNS: readonly MemberColumn[] = ['member', 'role', 'joined', 'lastActive'];

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter((part) => part !== '')
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? '')
    .join('');

export function MemberTable<T extends MemberRow>({
  label,
  members,
  columns = ALL_COLUMNS,
  extraColumns = [],
  roles,
  rowActions,
  empty,
  loading = false,
}: MemberTableProps<T>) {
  const built = useMemo(() => {
    const table: Record<MemberColumn, DataTableColumn<T>> = {
      member: {
        id: 'member',
        header: t('ui.work.members.member'),
        rowHeader: true,
        sortValue: (member) => member.name,
        cell: (member) => (
          <PersonCell
            name={member.name}
            {...(member.email === undefined ? {} : { secondary: member.email })}
            avatar={{
              initials: initialsOf(member.name),
              ...(member.avatarSrc === undefined ? {} : { src: member.avatarSrc }),
            }}
          />
        ),
      },
      role: {
        id: 'role',
        header: t('ui.work.members.role'),
        sortValue: (member) => member.roleName,
        cell: (member) =>
          roles !== undefined && (roles.canChange?.(member) ?? true) ? (
            <div className={styles['role']}>
              <Select
                label={t('ui.work.members.roleFor', { name: member.name })}
                hideLabel
                value={member.roleId}
                options={roles.options}
                onChange={(roleId) => {
                  if (roleId !== member.roleId) roles.onChange(member, roleId);
                }}
              />
            </div>
          ) : (
            member.roleName
          ),
      },
      joined: {
        id: 'joined',
        header: t('ui.work.members.joined'),
        sortValue: (member) => member.joinedAt ?? '',
        cell: (member) => (member.joinedAt === undefined ? '' : formatInstant(member.joinedAt, 'dateYear')),
      },
      lastActive: {
        id: 'lastActive',
        header: t('ui.work.members.lastActive'),
        sortValue: (member) => member.lastActiveAt ?? '',
        cell: (member) =>
          member.lastActiveAt == null ? t('ui.work.members.never') : formatInstant(member.lastActiveAt, 'dateYear'),
      },
    };
    const actionsColumn: DataTableColumn<T>[] =
      rowActions === undefined
        ? []
        : [
            {
              id: 'actions',
              header: t('ui.work.actionBar.label'),
              align: 'end',
              cell: (member) => {
                const items = rowActions(member);
                return items.length === 0 ? null : (
                  <Menu
                    label={t('ui.work.members.actionsFor', { name: member.name })}
                    icon="more"
                    items={items}
                    align="end"
                  />
                );
              },
            },
          ];
    return [...columns.map((id) => table[id]), ...extraColumns, ...actionsColumn];
  }, [columns, extraColumns, roles, rowActions]);

  return (
    <div data-ui="member-table">
      <DataTable
        label={label}
        columns={built}
        rows={members}
        getRowId={(member) => member.id}
        loading={loading}
        {...(empty === undefined ? {} : { empty })}
      />
    </div>
  );
}
