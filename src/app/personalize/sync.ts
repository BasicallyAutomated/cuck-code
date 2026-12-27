/**
 * The person's display choices in their account (capability `personalize.sync`; `GET`/`PATCH /v1/settings/display`).
 * The device's copy (src/theme/personalize-controller.ts) stays the one theme-boot paints from; this keeps it and the
 * account in step:
 *  - at start (and after each sign-in) the newer side wins: the account's record (`updatedAt`), unless the person
 *    changed something on this device after it (the controller's `changedAt`), in which case the device's choices
 *    are PATCHed; an account with no record gets the device's choices when they differ from the defaults;
 *  - every change the person makes is PATCHed (one at a time, in order); a failure keeps the change on the device
 *    and says so once.
 * Only while someone is signed in (any time in an app without accounts).
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { DEFAULT_PERSONALIZATION, type Personalization } from '../../../config/personalize.ts';
import type { DisplayPreferences, DisplayPreferencesPatch } from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { useThemeServices } from '../../theme/index.ts';
import { useToast } from '@cuckcode/ui';
import { useServices } from '../services.ts';

export const DISPLAY_PREFERENCES_KEY = ['personalize', 'display'] as const;
const UPDATE_SCOPE = { id: 'personalize.display' } as const;

const FIELDS = Object.keys(DEFAULT_PERSONALIZATION) as (keyof Personalization)[];

/** The choices of a server record (its `updatedAt` dropped). */
export function choicesOf(record: DisplayPreferences): DisplayPreferencesPatch {
  return Object.fromEntries(FIELDS.map((field) => [field, record[field]]));
}

const differsFromDefaults = (choices: Personalization): boolean =>
  FIELDS.some((field) => choices[field] !== DEFAULT_PERSONALIZATION[field]);

export function usePersonalizeSync(): void {
  const { api } = useServices();
  const { personalize } = useThemeServices();
  const toast = useToast();
  // One local person (L.11): the record is always theirs, never keyed per user.
  const record = useQuery({
    queryKey: DISPLAY_PREFERENCES_KEY,
    queryFn: ({ signal }) => api.getDisplayPreferences({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
  const warned = useRef(false);
  const update = useMutation({
    mutationKey: [...DISPLAY_PREFERENCES_KEY, 'update'],
    scope: UPDATE_SCOPE,
    mutationFn: (patch: DisplayPreferencesPatch) => api.updateDisplayPreferences(patch),
    onError: () => {
      if (warned.current) return;
      warned.current = true;
      toast.show({ title: t('personalize.sync.failed'), description: t('personalize.sync.failedDescription') });
    },
  });
  const { mutate } = update;

  // The account's record at start: it wins; an empty account takes the device's choices.
  const applied = useRef<DisplayPreferences | null>(null);
  useEffect(() => {
    const server = record.data;
    if (server === undefined || applied.current === server) return;
    applied.current = server;
    const local = personalize.get();
    const localAt = personalize.changedAt();
    // The newer side wins: the account's record, unless the person changed something here since it was saved.
    if (server.updatedAt !== null && (localAt === null || Date.parse(server.updatedAt) >= Date.parse(localAt))) {
      personalize.set(choicesOf(server) as Partial<Personalization>, 'remote');
      return;
    }
    if (localAt !== null || differsFromDefaults(local)) mutate(local);
  }, [record.data, personalize, mutate]);

  // Every change the person makes, as it happens.
  useEffect(() => {
    let previous = personalize.get();
    return personalize.onUserChange((next) => {
      const patch = Object.fromEntries(
        FIELDS.filter((field) => next[field] !== previous[field]).map((field) => [field, next[field]]),
      ) as DisplayPreferencesPatch;
      previous = next;
      if (Object.keys(patch).length > 0) mutate(patch);
    });
  }, [personalize, mutate]);
}

/** Mounted by the shell (ShellServices) while `personalize.sync` is on. */
export function PersonalizeSync() {
  usePersonalizeSync();
  return null;
}
