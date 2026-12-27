/** One registry entry's facts as a row's meta: its name, level, how it runs, its hosts and its read-only tools. */
import type { McpServerEntry } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import type { useCopy } from '../../../../copy/index.ts';
import type { MetaItem } from '@cuckcode/ui';

type Translate = ReturnType<typeof useCopy>;

export function entryMeta(entry: McpServerEntry, t: Translate): MetaItem[] {
  const hosts = entry.hosts.length;
  const reads = entry.readOnlyTools.length;
  return [
    { id: 'name', label: entry.name, mono: true },
    { id: 'level', label: t(`mcpServers.level.${entry.level}`) },
    { id: 'transport', label: t(`mcpServers.transport.${entry.transport}`) },
    {
      id: 'hosts',
      label:
        hosts === 0
          ? t('mcpServers.meta.hosts.none')
          : t(`mcpServers.meta.hosts.${pluralForm(hosts)}`, { count: formatCount(hosts) }),
    },
    {
      id: 'reads',
      label:
        reads === 0
          ? t('mcpServers.meta.readOnly.none')
          : t(`mcpServers.meta.readOnly.${pluralForm(reads)}`, { count: formatCount(reads) }),
    },
  ];
}
