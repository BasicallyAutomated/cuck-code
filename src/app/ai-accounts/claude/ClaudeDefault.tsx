/**
 * The app default Claude account (A4e.5; 2026-11-17): one picker of the
 * person's own Claude subscriptions and own Anthropic keys, or None. A project with no account of its own runs as it;
 * None (the starting answer) keeps such a project from starting Claude Code at all. A project's own choice always wins.
 */
import { useQuery } from '@tanstack/react-query';
import type { AiAccount } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Heading, Select, Skeleton, Stack, Text } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { claudeDefaultQuery, useSetClaudeDefault } from './queries.ts';

const NONE = 'none';

export function ClaudeDefault({ accounts }: { readonly accounts: readonly AiAccount[] }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(claudeDefaultQuery(api));
  const save = useSetClaudeDefault();
  const current = save.isPending ? (save.variables ?? NONE) : (query.data?.account?.id ?? NONE);
  return (
    <Stack gap="2">
      <Heading level={3} size="md">
        {t('aiAccounts.claude.default.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.claude.default.description')}
      </Text>
      {query.status === 'pending' ? (
        <Skeleton />
      ) : (
        <Select<string>
          id="claude-default-account"
          label={t('aiAccounts.claude.default.field')}
          value={current}
          onChange={(value) => {
            save.mutate(value === NONE ? null : value);
          }}
          options={[
            { value: NONE, label: t('aiAccounts.claude.default.none') },
            ...accounts.map((account) => ({
              value: account.id,
              label:
                account.kind === 'api-key'
                  ? t('aiAccounts.claude.projects.apiKey', { value: account.label })
                  : t('aiAccounts.claude.projects.subscription', { value: account.label }),
            })),
          ]}
        />
      )}
    </Stack>
  );
}
