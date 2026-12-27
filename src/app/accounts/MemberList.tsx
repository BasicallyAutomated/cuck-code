/**
 * Settings › Organization's members on a phone (compact; ./OrganizationSection.tsx shows the table wider): a row each
 * with the person's initials, name and email, a quiet line of icon-led facts (the role where it is fixed, "From
 * AutoHUB"), then the role's Select and the member's menu where they may change, under the text on a narrow row. The
 * same members, roles and actions as the table. Its own chunk, loaded only on a phone.
 */
import {
  Avatar,
  Badge,
  Inline,
  ListRow,
  Menu,
  RowList,
  Select,
  type MemberRow,
  type MenuItemSpec,
  type MetaItem,
  type SelectOption,
} from '@cuckcode/ui';
import type { OrganizationMember } from '../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { initialsOf } from '../shell/account/local-person.ts';

/** A member as the table and the list show it. */
export interface MemberLine extends MemberRow {
  readonly member: OrganizationMember;
}

export function MemberList({
  label,
  lines,
  roles,
  fixed,
  onRole,
  actionsOf,
}: {
  readonly label: CopyText;
  readonly lines: readonly MemberLine[];
  readonly roles: readonly SelectOption<string>[];
  readonly fixed: (line: MemberLine) => boolean;
  readonly onRole: (line: MemberLine, roleId: string) => void;
  readonly actionsOf: (line: MemberLine) => MenuItemSpec[];
}) {
  const t = useCopy();
  return (
    <RowList label={label}>
      {lines.map((line) => {
        const changeable = !fixed(line);
        const actions = actionsOf(line);
        const facts: MetaItem[] = [
          ...(changeable ? [] : [{ id: 'role', icon: 'role', label: line.roleName } as const]),
          ...(line.member.fromHub === true
            ? [{ id: 'source', icon: 'link', label: t('accounts.organization.hub.badge') } as const]
            : []),
        ];
        const controls = (
          <Inline gap="2" align="center">
            {changeable ? (
              <Select
                label={t('accounts.organization.roleFor', { name: line.name })}
                hideLabel
                value={line.roleId}
                options={roles}
                onChange={(roleId) => {
                  if (roleId !== line.roleId) onRole(line, roleId);
                }}
              />
            ) : null}
            {actions.length === 0 ? null : (
              <Menu
                label={t('accounts.organization.actionsFor', { name: line.name })}
                icon="more"
                items={actions}
                align="end"
              />
            )}
          </Inline>
        );
        return (
          <ListRow
            key={line.id}
            title={line.name}
            {...(line.email === undefined ? {} : { description: line.email })}
            leading={
              <Avatar
                label={t('accounts.data', { value: line.name })}
                initials={initialsOf(line.name)}
                tone={line.member.disabled ? 'neutral' : 'accent'}
                size="sm"
              />
            }
            {...(line.member.disabled
              ? { badges: <Badge tone="warning">{t('accounts.organization.disabled')}</Badge> }
              : {})}
            {...(facts.length === 0 ? {} : { meta: facts, metaSeparator: 'none' as const })}
            {...(changeable || actions.length > 0 ? { trailing: controls } : {})}
          />
        );
      })}
    </RowList>
  );
}
