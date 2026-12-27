/**
 * ToolPermissionList — per group a Heading and a RowList of ListRows: the tool's title, its machine name in mono, its
 * description, a "Read-only" badge, and a PermissionControl named "Permission for {tool}". A section per group,
 * named by its heading; the whole list is a group named by `label`.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { ToolPermissionGroup, ToolPermissionListProps } from '../types.ts';
import { Badge } from '../Badge/Badge.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { ListRow } from '../ListRow/ListRow.tsx';
import { PermissionControl } from '../PermissionControl/PermissionControl.tsx';
import { RowList } from '../RowList/RowList.tsx';
import styles from './ToolPermissionList.module.css';

function Group({
  group,
  headingLevel,
  onChange,
}: {
  readonly group: ToolPermissionGroup;
  readonly headingLevel: 3 | 4;
  readonly onChange: ToolPermissionListProps['onChange'];
}) {
  const headingId = useId();
  return (
    <section className={styles['group']} aria-labelledby={headingId}>
      <Heading level={headingLevel} size="sm" id={headingId}>
        {group.title}
      </Heading>
      <RowList label={t('ui.toolPermission.groupLabel', { group: group.title })}>
        {group.items.map((tool) => (
          <ListRow
            key={tool.id}
            title={tool.title}
            description={tool.description}
            meta={[{ id: 'name', label: tool.name, mono: true }]}
            trailing={
              <>
                {tool.readOnly === true ? <Badge tone="neutral">{t('ui.toolPermission.readOnly')}</Badge> : null}
                <PermissionControl
                  value={tool.permission}
                  label={t('ui.toolPermission.permissionFor', { tool: tool.title })}
                  disabled={tool.pending === true}
                  onChange={(permission) => {
                    onChange(tool.id, permission);
                  }}
                />
              </>
            }
          />
        ))}
      </RowList>
    </section>
  );
}

export function ToolPermissionList({ label, groups, onChange, headingLevel = 3, empty }: ToolPermissionListProps) {
  const shown = groups.filter((group) => group.items.length > 0);
  return (
    <div role="group" aria-label={label} className={styles['tool-permission-list']} data-ui="tool-permission-list">
      {shown.length === 0 && empty !== undefined ? <p className={styles['empty']}>{empty}</p> : null}
      {shown.map((group) => (
        <Group key={group.id} group={group} headingLevel={headingLevel} onChange={onChange} />
      ))}
    </div>
  );
}
