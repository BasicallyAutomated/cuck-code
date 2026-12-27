/**
 * Remote feature flags for components: `useFlag(name)` is the flag's value now (config/flags.ts lists them).
 * With `flags.remote` on, one shared query asks GET /v1/flags (stale after 5 minutes) and remembers each answer
 * on the device; until it answers (or when it fails) the remembered values apply, then the defaults. Off: the
 * defaults, and no request. Dev and e2e builds layer the Lab's local overrides on top.
 *
 * A flag only narrows what a capability built: read `CAPABILITIES.x.y && flag`, never a flag alone for a
 * switched-off capability's UI.
 */
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FLAG_NAMES, FLAGS, type FlagName } from '../../../config/flags.ts';
import type { ApiClient } from '../../api/index.ts';
import type { FlagState } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import {
  knownValues,
  readOverrides,
  readRememberedFlags,
  rememberFlags,
  resolveFlag,
  subscribeOverrides,
} from './store.ts';

const REMOTE: boolean = CAPABILITIES.flags.remote;

export const flagsQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: ['flags'],
    queryFn: async ({ signal }) => {
      const answer = await api.getFlags({ signal });
      const values = knownValues(answer.flags);
      rememberFlags(values);
      return { values, subject: answer.subject };
    },
    staleTime: 5 * 60_000,
  });

let remembered: ReturnType<typeof readRememberedFlags> | null = null;
const rememberedFlags = () => (remembered ??= readRememberedFlags());

const noOverrides = (): (() => void) => () => undefined;

function useOverrides() {
  return useSyncExternalStore(__DEV_SURFACES__ ? subscribeOverrides : noOverrides, readOverrides, readOverrides);
}

function useRemote(enabled: boolean) {
  const { api } = useServices();
  return useQuery({ ...flagsQuery(api), enabled });
}

/** A flag's value now. */
export function useFlag(name: FlagName, remote: boolean = REMOTE): boolean {
  const overrides = useOverrides();
  const { data } = useRemote(remote);
  return resolveFlag(name, {
    overrides,
    ...(remote && data !== undefined ? { remote: data.values } : {}),
    ...(remote ? { remembered: rememberedFlags() } : {}),
  });
}

/** Every flag with its sources, for the override panel (the Lab's Platform view). */
export function useFlagStates(remote: boolean = REMOTE): readonly FlagState[] {
  const overrides = useOverrides();
  const { data } = useRemote(remote);
  const values = remote ? data?.values : undefined;
  return FLAG_NAMES.map((name) => ({
    name,
    description: FLAGS[name].description,
    defaultValue: FLAGS[name].default,
    remoteValue: values?.[name] ?? null,
    override: overrides[name] ?? null,
    value: resolveFlag(name, {
      overrides,
      ...(values === undefined ? {} : { remote: values }),
      ...(remote ? { remembered: rememberedFlags() } : {}),
    }),
  }));
}

/** Tests: forget the remembered values read at first use. */
export function resetRememberedFlagsForTests(): void {
  remembered = null;
}

/** Asks for the flags once the shell is up (ShellServices), so the answer lands before most pages ask. */
export function useFlagsWarmup(remote: boolean = REMOTE): void {
  useRemote(remote);
}
