/**
 * The pool of this scope's place: an ordered list of accounts (organisation: the organisation's pool; person: the
 * person's own). Order is the order they are tried; the default puts subscriptions before keys. Strict by default:
 * "May borrow from" is an explicit choice and every borrowed call is marked on its ledger row. `server`: the default
 * pool instead (Admin › Default AI pool, A1c.6): the organisation's accounts, and it borrows from nowhere.
 */
import { useQuery } from '@tanstack/react-query';
import type { AiAccount, AiAccountScope, AiPool, AiPoolLevel } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { useCopy } from '../../copy/index.ts';
import { Button, Combobox, Heading, Inline, ListRow, RowList, Select, Stack, Text } from '@cuckcode/ui';
import { aiPoolsQuery } from './queries.ts';
import { useSetPool } from './use-accounts.ts';

const BORROW_NONE = 'none';

export function PoolEditor({
  scope,
  accounts,
  server = false,
}: {
  readonly scope: AiAccountScope;
  readonly accounts: readonly AiAccount[];
  /** Edit the default (server-level) pool; needs `scope: 'organization'` (it holds the organisation's accounts). */
  readonly server?: boolean;
}) {
  const t = useCopy();
  const { api } = useServices();
  const pools = useQuery(aiPoolsQuery(api));
  const save = useSetPool();
  const level: AiPoolLevel = scope === 'person' ? 'person' : server ? 'server' : 'organization';
  const ownerId = scope === 'person' ? (accounts.find((a) => a.scope === 'person')?.ownerUserId ?? null) : null;
  const current: AiPool | undefined = pools.data?.pools.find(
    (pool) => pool.level === level && (scope === 'organization' || pool.ownerId === ownerId),
  );
  const pool: AiPool = current ?? { level, ownerId, accountIds: [], borrowFrom: null };
  const mine = accounts.filter((account) => account.scope === scope && account.status.kind !== 'revoked');
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const canSave = scope === 'organization' || ownerId !== null;
  const write = (next: Partial<AiPool>): void => {
    save.mutate({ ...pool, ...next });
  };
  const move = (index: number, by: -1 | 1): void => {
    const ids = [...pool.accountIds];
    const target = index + by;
    const a = ids[index];
    const b = ids[target];
    if (a === undefined || b === undefined) return;
    ids[index] = b;
    ids[target] = a;
    write({ accountIds: ids });
  };
  const addable = mine.filter((account) => !pool.accountIds.includes(account.id));

  return (
    <Stack gap="3">
      <Heading level={3} size="md">
        {t('aiAccounts.pools.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.pools.description')}
      </Text>
      {pool.accountIds.length === 0 ? (
        <Text>{t('aiAccounts.pools.empty')}</Text>
      ) : (
        <RowList label={t('aiAccounts.pools.order')}>
          {pool.accountIds.map((id, index) => (
            <ListRow
              key={id}
              title={`${String(index + 1)}. ${byId.get(id)?.label ?? id}`}
              trailing={
                <Inline gap="2" wrap>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={index === 0 || save.isPending}
                    onClick={() => {
                      move(index, -1);
                    }}
                  >
                    {t('aiAccounts.pools.up')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={index === pool.accountIds.length - 1 || save.isPending}
                    onClick={() => {
                      move(index, 1);
                    }}
                  >
                    {t('aiAccounts.pools.down')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={save.isPending}
                    onClick={() => {
                      write({ accountIds: pool.accountIds.filter((other) => other !== id) });
                    }}
                  >
                    {t('aiAccounts.pools.remove')}
                  </Button>
                </Inline>
              }
            />
          ))}
        </RowList>
      )}
      {canSave && addable.length > 0 ? (
        <Combobox
          id={`pool-add-${level}`}
          label={t('aiAccounts.pools.add')}
          value={null}
          onChange={(id) => {
            if (id !== null) write({ accountIds: [...pool.accountIds, id] });
          }}
          options={addable.map((account) => ({ value: account.id, label: account.label }))}
        />
      ) : null}
      {scope === 'organization' && !server ? (
        <Select<string>
          id="pool-borrow"
          label={t('aiAccounts.pools.borrow')}
          value={pool.borrowFrom === null ? BORROW_NONE : pool.borrowFrom.level}
          onChange={(value) => {
            write({ borrowFrom: value === BORROW_NONE ? null : { level: value as AiPoolLevel, ownerId: null } });
          }}
          options={[
            { value: BORROW_NONE, label: t('aiAccounts.pools.borrowNone') },
            { value: 'server', label: t('aiAccounts.pools.server') },
          ]}
        />
      ) : null}
    </Stack>
  );
}
