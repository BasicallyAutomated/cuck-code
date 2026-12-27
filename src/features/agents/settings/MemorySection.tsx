/**
 * Settings › Projects & data › Memory (capability `agents.memory`): the switch that turns memory off
 * (Personalization's `useMemory`, applied at once), one line saying how much is remembered (one small count query:
 * a one-note page carries the counts), and a link to the Memory module, wherever config/workbench.ts places it,
 * where every note is listed, filtered, edited and reviewed. The notes themselves are not in Settings: their list
 * is long, and it is the Memory module's.
 */
import { useQuery } from '@tanstack/react-query';
import { sharedMemoriesQuery } from '../../../app/memory/MemoryNotesData.ts';
import { useServices } from '../../../app/services.ts';
import { pluralForm } from '../../../app/shell/format.ts';
import { useCopy } from '../../../copy/index.ts';
import { Link, SettingRow, Skeleton, Stack, Switch, Text } from '@cuckcode/ui';
import { manageMemoryPath } from './memory-link.ts';
import { usePendingUseMemory, usePersonalization, useUpdatePersonalization } from './use-personalization.ts';

/**
 * The count needs no notes: the smallest page the list answers. No scope, like the Memory module's list it links to
 * (its `all` mode: every note this person can see, which its "Applies to" filter narrows), so the two agree.
 */
const COUNT_QUERY = { limit: 1 } as const;

/**
 * The memory switch (Personalization's `useMemory`), once it has loaded. It lives here while this section ships;
 * Personalization shows it only when `agents.memory` is off.
 */
function MemorySwitch() {
  const t = useCopy();
  const personalization = usePersonalization();
  const update = useUpdatePersonalization();
  const pending = usePendingUseMemory();
  const server = personalization.data;
  if (server === undefined) return <Skeleton />;
  return (
    <Switch
      label={t('agents.personalization.memory.label')}
      description={t('agents.personalization.memory.description')}
      checked={pending ?? server.useMemory}
      onChange={(useMemory) => {
        update.mutate({ patch: { useMemory }, failureKey: 'agents.personalization.memory.saveFailed' });
      }}
    />
  );
}

function MemoryCount() {
  const t = useCopy();
  const { api } = useServices();
  const page = useQuery(sharedMemoriesQuery(api, COUNT_QUERY));
  const counts = page.data?.counts;
  if (counts === undefined) return page.status === 'error' ? null : <Skeleton />;
  return (
    <Text tone="muted">
      {t(`settings.memory.summary.${pluralForm(counts.published)}`, {
        notes: counts.published,
        review: counts.review,
      })}
    </Text>
  );
}

export function MemorySection() {
  const more = manageMemoryPath();
  const t = useCopy();
  return (
    <Stack gap="4">
      <SettingRow>
        <MemorySwitch />
      </SettingRow>
      <SettingRow description={t('agents.aboutYou.description')}>
        <MemoryCount />
      </SettingRow>
      {more === null ? null : (
        <SettingRow>
          <Link to={more}>{t('settings.memory.manage')}</Link>
        </SettingRow>
      )}
    </Stack>
  );
}

export const Component = MemorySection;
