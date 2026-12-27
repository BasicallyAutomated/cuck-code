/**
 * Each project's Claude account (A4e.5): a picker per project of the person's own Claude subscriptions and own
 * Anthropic keys, or None. The choice is per project AND person (each member picks their own; nobody sees another's).
 * None means the project has no account of its own: it runs as the person's default when they set one (the option
 * then says which), and otherwise Claude Code does not start there; nothing falls back to another account.
 *
 * With an account, a switch says whether the project's SESSIONS run on Claude Code as that account (on by default: its
 * usage, not the API) or on this app's own agent (billed to the API pools), and the row says which they run on now. A
 * second choice says what happens when the account runs out: stop and say so (the default), keep running Claude Code on
 * the account's own extra usage, or continue on the API (this app's agent, the project's model chain). Never another
 * Claude account.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { CLAUDE_WHEN_OUT, type AiAccount, type ClaudeWhenOut, type CodeProject } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Heading, ListRow, RowList, Select, Skeleton, Stack, StateView, Text } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { toAsyncState } from '../../shell/index.ts';
import { claudeAccountQuery, claudeProjectsQuery, useSetClaudeAccount, useSetClaudeSessions } from './queries.ts';

const NONE = 'none';

function ProjectRow({ project, accounts }: { readonly project: CodeProject; readonly accounts: readonly AiAccount[] }) {
  const t = useCopy();
  const { api } = useServices();
  const assignment = useQuery(claudeAccountQuery(api, project.id));
  const save = useSetClaudeAccount();
  const own = assignment.data?.source === 'project' ? (assignment.data.account?.id ?? NONE) : NONE;
  const current = save.isPending ? (save.variables.accountId ?? NONE) : own;
  const fallback = assignment.data?.source === 'default' ? assignment.data.account : null;
  const sessions = useSetClaudeSessions();
  const account = assignment.data?.account ?? null;
  const whenOut: ClaudeWhenOut =
    sessions.isPending && sessions.variables.whenOut !== undefined
      ? sessions.variables.whenOut
      : (assignment.data?.whenOut ?? 'stop');
  return (
    <ListRow
      title={project.name}
      description={t('aiAccounts.claude.projects.sessions.hint')}
      trailing={
        assignment.status === 'pending' ? (
          <Skeleton />
        ) : (
          <Stack gap="2">
            <Select<string>
              id={`claude-account-${project.id}`}
              label={t('aiAccounts.claude.projects.field', { project: project.name })}
              value={current}
              onChange={(value) => {
                save.mutate({ projectId: project.id, accountId: value === NONE ? null : value });
              }}
              options={[
                {
                  value: NONE,
                  label:
                    fallback === null
                      ? t('aiAccounts.claude.projects.none')
                      : t('aiAccounts.claude.projects.useDefault', { value: fallback.label }),
                },
                ...accounts.map((account) => ({
                  value: account.id,
                  label:
                    account.kind === 'api-key'
                      ? t('aiAccounts.claude.projects.apiKey', { value: account.label })
                      : t('aiAccounts.claude.projects.subscription', { value: account.label }),
                })),
              ]}
            />
            {account === null ? null : (
              <Select<ClaudeWhenOut>
                id={`claude-when-out-${project.id}`}
                label={t('aiAccounts.claude.projects.whenOut.field', { project: project.name })}
                description={t('aiAccounts.claude.projects.whenOut.description')}
                value={whenOut}
                onChange={(value) => {
                  sessions.mutate({ projectId: project.id, whenOut: value });
                }}
                options={CLAUDE_WHEN_OUT.map((value) => ({
                  value,
                  label: t(`aiAccounts.claude.projects.whenOut.options.${value}`),
                }))}
              />
            )}
          </Stack>
        )
      }
    />
  );
}

export function ProjectAccounts({ accounts }: { readonly accounts: readonly AiAccount[] }) {
  const t = useCopy();
  const { api } = useServices();
  const projects = useQuery(claudeProjectsQuery(api));
  const { refetch } = projects;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Stack gap="3">
      <Heading level={3} size="md">
        {t('aiAccounts.claude.projects.title')}
      </Heading>
      <Text size="sm" tone="muted">
        {t('aiAccounts.claude.projects.description')}
      </Text>
      <StateView
        state={toAsyncState({ status: projects.status, data: projects.data, error: projects.error }, retry)}
        label={t('aiAccounts.claude.projects.title')}
        isEmpty={(data) => data.data.length === 0}
        empty={{ icon: 'folder', title: t('aiAccounts.claude.projects.empty') }}
        errorTitle={t('aiAccounts.claude.projects.errorTitle')}
      >
        {(data) => (
          <RowList label={t('aiAccounts.claude.projects.title')}>
            {data.data.map((project) => (
              <ProjectRow key={project.id} project={project} accounts={accounts} />
            ))}
          </RowList>
        )}
      </StateView>
    </Stack>
  );
}
