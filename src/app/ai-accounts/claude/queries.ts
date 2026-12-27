/** A project's Claude account, the app default and the rollover note: query keys, options and the two mutations. */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ApiErrorCode,
  ClaudeAccountAssignment,
  ClaudeDefaultAccount,
  Id,
  SetClaudeSessionsRequest,
} from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { allCodeProjects } from '../../code/projects.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { signInStateKey, type SignInApi } from './sign-in-api.ts';

export const claudeAccountKey = (projectId: Id) => ['ai-claude-account', projectId] as const;
const claudeDefaultKey = ['ai-claude-default'] as const;

/** The person's app default Claude account (what a project with none of its own runs as). */
export const claudeDefaultQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: claudeDefaultKey,
    queryFn: ({ signal }) => api.getClaudeDefault({ signal }),
  });

/** Reused for a minute (it changes when the person changes it here, which writes the answer into the cache). */
export const CLAUDE_ACCOUNT_STALE_MS = 60_000;

export const claudeAccountQuery = (api: ApiClient, projectId: Id) =>
  queryOptions({
    queryKey: claudeAccountKey(projectId),
    queryFn: ({ signal }) => api.getClaudeAccount(projectId, { signal }),
    staleTime: CLAUDE_ACCOUNT_STALE_MS,
  });

/** Whether an account is signed in to a harness on the server (its CLI's own answer; Claude Code's or another's). */
export const signInStateQuery = (signIn: SignInApi, accountId: Id) =>
  queryOptions({
    queryKey: signInStateKey(signIn.harness, accountId),
    queryFn: ({ signal }) => signIn.state(accountId, { signal }),
    staleTime: 10_000,
  });

export const claudeRolloverQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: ['ai-claude-rollover'] as const,
    queryFn: ({ signal }) => api.getClaudeRollover({ signal }),
  });

export const claudeProjectsQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: ['ai-claude-projects'] as const,
    queryFn: ({ signal }) => allCodeProjects(api, signal),
  });

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

export function useSetClaudeAccount() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ projectId, accountId }: { readonly projectId: Id; readonly accountId: Id | null }) =>
      api.setClaudeAccount(projectId, { accountId }),
    onSuccess: (assignment: ClaudeAccountAssignment) => {
      client.setQueryData(claudeAccountKey(assignment.projectId), assignment);
    },
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.claude.projects.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}

export function useSetClaudeDefault() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (accountId: Id | null) => api.setClaudeDefault({ accountId }),
    onSuccess: (answer: ClaudeDefaultAccount) => {
      client.setQueryData(claudeDefaultKey, answer);
      // Every project with no account of its own now runs as the new default (or is refused): read them again.
      void client.invalidateQueries({ queryKey: ['ai-claude-account'] });
    },
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.claude.default.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}

/** Claude Code on the server's machine: its version, or that it is missing (asked again on each read). */
export const claudeCodeQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: ['ai-claude-code'] as const,
    queryFn: ({ signal }) => api.getClaudeCode({ signal }),
    staleTime: 30_000,
  });

/** Whether a project's sessions run on its Claude account for the person, or on the app's own agent. */
export function useSetClaudeSessions() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ projectId, ...change }: { readonly projectId: Id } & SetClaudeSessionsRequest) =>
      api.setClaudeSessions(projectId, change),
    onSuccess: (assignment: ClaudeAccountAssignment) => {
      client.setQueryData(claudeAccountKey(assignment.projectId), assignment);
      // A session header's "Runs on" reads it too.
      void client.invalidateQueries({ queryKey: ['code', 'session-runs-on'] });
    },
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.claude.projects.sessions.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}
