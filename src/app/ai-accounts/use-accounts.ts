/**
 * AI accounts' mutations. Each writes the server's answer into the cache and says what failed in a toast with the
 * error code's catalog text. A key crosses here once, inward, in a mutation's variables: nothing keeps it (no cache
 * entry, no URL, no log), and the server's answers carry only the last four characters.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AiAccount,
  AiAccountKeyCheck,
  AiAccountList,
  AiAccountPatch,
  AiPool,
  AiPoolList,
  ApiErrorCode,
  CreateAiAccountRequest,
  Id,
  ModelListing,
} from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { AI_ACCOUNTS_KEY, AI_POOLS_KEY, MODEL_LISTING_KEY } from './queries.ts';

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

function useFailureToast() {
  const toast = useToast();
  return (error: unknown): void => {
    toast.show({
      title: t('aiAccounts.accounts.saveFailed'),
      description: t(errorCopyKey(toApiErrorBody(error).code)),
      tone: 'danger',
    });
  };
}

export function useCreateAccount() {
  const { api } = useServices();
  const client = useQueryClient();
  const fail = useFailureToast();
  return useMutation({
    mutationFn: (body: CreateAiAccountRequest) => api.createAiAccount(body),
    onSuccess: (account: AiAccount) => {
      client.setQueryData<AiAccountList>(AI_ACCOUNTS_KEY, (list) =>
        list === undefined ? list : { accounts: [...list.accounts, account] },
      );
    },
    onError: fail,
  });
}

export function useUpdateAccount() {
  const { api } = useServices();
  const client = useQueryClient();
  const fail = useFailureToast();
  return useMutation({
    mutationFn: ({ id, patch }: { readonly id: Id; readonly patch: AiAccountPatch }) => api.updateAiAccount(id, patch),
    onSuccess: (account: AiAccount) => {
      client.setQueryData<AiAccountList>(AI_ACCOUNTS_KEY, (list) =>
        list === undefined
          ? list
          : { accounts: list.accounts.map((item) => (item.id === account.id ? account : item)) },
      );
      void client.invalidateQueries({ queryKey: ['ai-billed-to'] });
    },
    onError: fail,
  });
}

/** "Check now": asks the vendor whether the key works; the answer (and a lifted hold) is said in a toast. */
export function useCheckAccountKey() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: Id) => api.checkAiAccountKey(id),
    onSuccess: (result: AiAccountKeyCheck) => {
      const { account, check } = result;
      client.setQueryData<AiAccountList>(AI_ACCOUNTS_KEY, (list) =>
        list === undefined
          ? list
          : { accounts: list.accounts.map((item) => (item.id === account.id ? account : item)) },
      );
      if (result.cleared) void client.invalidateQueries({ queryKey: ['ai-billed-to'] });
      const title =
        check.outcome === 'ok'
          ? result.cleared
            ? t('aiAccounts.accounts.check.cleared', { label: account.label })
            : t('aiAccounts.accounts.check.ok', { label: account.label })
          : check.outcome === 'refused'
            ? t('aiAccounts.accounts.check.refused', { label: account.label, detail: check.detail })
            : t('aiAccounts.accounts.check.unknown', { label: account.label, detail: check.detail });
      toast.show({ title, tone: check.outcome === 'ok' ? 'success' : 'danger' });
    },
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.accounts.check.failed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}

export function useDeleteAccount() {
  const { api } = useServices();
  const client = useQueryClient();
  const fail = useFailureToast();
  return useMutation({
    mutationFn: (id: Id) => api.deleteAiAccount(id),
    onSuccess: (gone) => {
      client.setQueryData<AiAccountList>(AI_ACCOUNTS_KEY, (list) =>
        list === undefined ? list : { accounts: list.accounts.filter((item) => item.id !== gone.id) },
      );
      void client.invalidateQueries({ queryKey: AI_POOLS_KEY });
    },
    onError: fail,
  });
}

export function useSetPool() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (pool: AiPool) => api.setAiPool(pool),
    onSuccess: (saved: AiPool) => {
      client.setQueryData<AiPoolList>(AI_POOLS_KEY, (list) => {
        if (list === undefined) return list;
        const same = (pool: AiPool) => pool.level === saved.level && pool.ownerId === saved.ownerId;
        return {
          pools: list.pools.some(same) ? list.pools.map((pool) => (same(pool) ? saved : pool)) : [...list.pools, saved],
        };
      });
      void client.invalidateQueries({ queryKey: ['ai-billed-to'] });
    },
    onError: (error) => {
      toast.show({
        title: t('aiAccounts.pools.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}

/**
 * "Refresh models": every key asks its vendor again; the answer (each key's new count, or why it did not answer) replaces
 * the list, and the pickers read the catalogue afresh.
 */
export function useRefreshModelListing() {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: () => api.refreshModelListing(),
    onSuccess: (listing: ModelListing) => {
      client.setQueryData<ModelListing>(MODEL_LISTING_KEY, listing);
      void client.invalidateQueries({ queryKey: ['models'] });
    },
    onError: (error: unknown) => {
      toast.show({
        title: t('aiAccounts.listing.refreshFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}
