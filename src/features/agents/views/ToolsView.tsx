/**
 * Tools: the tool registry — every built-in tool and every connected connector's, grouped by where it comes from,
 * each with its permission (allow / ask / never; ToolPermissionList), searched in place.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import type { ToolInfo, ToolList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { EmptyState, Stack, StateView, TextField, ToolPermissionList, type ToolPermissionGroup } from '@cuckcode/ui';
import { toolsQuery } from '../queries.ts';
import { toPermissionItem, usePendingPermissions, useSetToolPermission } from './tool-permission.ts';
import styles from '../agents.module.css';

const BUILTIN_GROUP = 'builtin';

export function ToolsView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(toolsQuery(api));
  const setPermission = useSetToolPermission();
  const pending = usePendingPermissions();
  const [search, setSearch] = useState('');
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const words = search.trim().toLocaleLowerCase();
  const matches = (tool: ToolInfo): boolean =>
    words === '' || `${tool.title}\n${tool.name}\n${tool.description}`.toLocaleLowerCase().includes(words);

  /** Built-in first, then one group per connector, in the registry's order. */
  const groupsOf = (tools: readonly ToolInfo[]): ToolPermissionGroup[] => {
    const groups = new Map<string, { title: ToolPermissionGroup['title']; tools: ToolInfo[] }>();
    for (const tool of tools) {
      const id = tool.source.kind === 'builtin' ? BUILTIN_GROUP : tool.source.connectorId;
      const title = tool.source.kind === 'builtin' ? t('agents.tools.builtin') : tool.source.connectorName;
      const group = groups.get(id) ?? { title, tools: [] };
      group.tools.push(tool);
      groups.set(id, group);
    }
    return [...groups].map(([id, group]) => ({
      id,
      title: group.title,
      items: group.tools.map((tool) => toPermissionItem(tool, pending)),
    }));
  };

  return (
    <Stack gap="4">
      <div className={styles['toolbar']}>
        <div className={styles['search']}>
          <TextField
            type="search"
            label={t('agents.tools.searchLabel')}
            hideLabel
            placeholder={t('agents.common.search')}
            value={search}
            onChange={setSearch}
            autoComplete="off"
          />
        </div>
      </div>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.tools.regionLabel')}
        isEmpty={(data: ToolList) => data.tools.length === 0}
        empty={{ icon: 'tool', title: t('agents.tools.empty.title'), description: t('agents.tools.empty.description') }}
        errorTitle={t('agents.tools.errorTitle')}
      >
        {(data) => {
          const shown = data.tools.filter(matches);
          if (shown.length === 0) return <EmptyState icon="search" title={t('agents.common.noMatch')} />;
          return (
            <ToolPermissionList
              label={t('agents.tools.listLabel')}
              groups={groupsOf(shown)}
              onChange={(toolId, permission) => {
                setPermission.mutate({ toolId, permission });
              }}
            />
          );
        }}
      </StateView>
    </Stack>
  );
}
