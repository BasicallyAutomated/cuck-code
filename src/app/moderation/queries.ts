/**
 * Trust and safety's server state (capability group `moderation`, contract src/api/contract/moderation.ts): the
 * user's blocks and mutes (asked once, kept fresh by every change), their reports (paged), and the mutations. Every
 * answer is written into the cache; a block also refreshes the conversation lists (the server drops the blocked
 * person's direct conversations). A switched-off piece never asks: its hook is disabled.
 */
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ApiClient } from '../../api/index.ts';
import type { BlockedPeople, CreateReportRequest, Id, Mute, MuteTarget, Mutes } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';

export const MODERATION_QUERY_KEY = ['moderation'] as const;
export const BLOCKS_QUERY_KEY = [...MODERATION_QUERY_KEY, 'blocks'] as const;
export const MUTES_QUERY_KEY = [...MODERATION_QUERY_KEY, 'mutes'] as const;
export const MY_REPORTS_QUERY_KEY = [...MODERATION_QUERY_KEY, 'reports'] as const;
export const REPORT_MUTATION_KEY = [...MODERATION_QUERY_KEY, 'report'] as const;
export const BLOCK_MUTATION_KEY = [...MODERATION_QUERY_KEY, 'block'] as const;
export const MUTE_MUTATION_KEY = [...MODERATION_QUERY_KEY, 'mute'] as const;

/** Blocks and mutes change only by the user's own hand: kept for the session, refreshed by each change. */
const KEPT = { staleTime: Infinity } as const;

export const blocksQuery = (api: ApiClient) =>
  queryOptions({ queryKey: BLOCKS_QUERY_KEY, queryFn: ({ signal }) => api.listBlockedPeople({ signal }), ...KEPT });

export const mutesQuery = (api: ApiClient) =>
  queryOptions({ queryKey: MUTES_QUERY_KEY, queryFn: ({ signal }) => api.listMutes({ signal }), ...KEPT });

const PAGE = 20;

/** The user's reports, newest first (pages reach back with `prevCursor`). */
export const myReportsQuery = (api: ApiClient) =>
  infiniteQueryOptions({
    queryKey: MY_REPORTS_QUERY_KEY,
    queryFn: ({ pageParam, signal }) =>
      api.listMyReports({ limit: PAGE, ...(pageParam === null ? {} : { before: pageParam }) }, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.prevCursor,
  });

const NONE: ReadonlySet<Id> = new Set();

/** The people the user blocked (empty while unknown, and always with `moderation.blockMute` off). */
export function useBlockedIds(): ReadonlySet<Id> {
  const { api } = useServices();
  const query = useQuery({ ...blocksQuery(api), enabled: CAPABILITIES.moderation.blockMute });
  return useMemo(
    () => (query.data === undefined ? NONE : new Set(query.data.blocks.map((block) => block.personId))),
    [query.data],
  );
}

export function useBlockedPeople() {
  const { api } = useServices();
  return useQuery(blocksQuery(api));
}

/** The user's mutes (none while unknown, and always with `moderation.blockMute` off). */
export function useMutes(): readonly Mute[] {
  const { api } = useServices();
  const query = useQuery({ ...mutesQuery(api), enabled: CAPABILITIES.moderation.blockMute });
  return query.data?.mutes ?? [];
}

/** The mute of `target`, if any. */
export const muteOf = (mutes: readonly Mute[], target: MuteTarget): Mute | undefined =>
  mutes.find((mute) => mute.target.kind === target.kind && mute.target.id === target.id);

/** After a block changes: the blocks, and every conversation list (the server filters blocked people out). */
function afterBlockChange(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: BLOCKS_QUERY_KEY });
  void client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== MODERATION_QUERY_KEY[0] });
}

export function useBlock() {
  const { api } = useServices();
  return useMutation({
    mutationKey: BLOCK_MUTATION_KEY,
    mutationFn: ({ personId, blocked }: { readonly personId: Id; readonly blocked: boolean }) =>
      blocked ? api.blockPerson({ personId }).then(() => null) : api.unblockPerson(personId),
    onSuccess: (_result, { personId, blocked }, _context, { client }) => {
      client.setQueryData<BlockedPeople>(BLOCKS_QUERY_KEY, (current) =>
        current === undefined || blocked
          ? current
          : { blocks: current.blocks.filter((block) => block.personId !== personId) },
      );
      afterBlockChange(client);
    },
  });
}

export function useMute() {
  const { api } = useServices();
  return useMutation({
    mutationKey: MUTE_MUTATION_KEY,
    mutationFn: (change: { readonly target: MuteTarget; readonly mute: Mute | undefined }) =>
      change.mute === undefined
        ? api.createMute({ target: change.target, until: null })
        : api.deleteMute(change.mute.id).then(() => null),
    onSuccess: (result, change, _context, { client }) => {
      client.setQueryData<Mutes>(MUTES_QUERY_KEY, (current) => {
        if (current === undefined) return current;
        const others = current.mutes.filter((mute) => mute.id !== change.mute?.id);
        return { mutes: result === null ? others : [...others, result] };
      });
    },
  });
}

export function useCreateReport() {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationKey: REPORT_MUTATION_KEY,
    mutationFn: (request: CreateReportRequest) => api.createReport(request),
    onSuccess: (_report, request) => {
      void client.invalidateQueries({ queryKey: MY_REPORTS_QUERY_KEY });
      if (request.alsoBlock) afterBlockChange(client);
    },
  });
}
