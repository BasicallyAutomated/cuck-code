/**
 * A machine's People, in its details for this app's admins where the build has people (accounts phase 5,
 * 2026-12-06): who it is assigned to besides the admins (who hold every machine),
 * each with how ("Assigned" by an admin, or "Stockyard" when its AutoHUB's Stockyard gave it) and since when, and
 * Unassign, asked first; "Assign to…" picks people of this app (AddMembersDialog with no role: anyone not disabled,
 * not an admin and not holding it yet). Four states through StateView, its empty one a quiet line under the heading
 * (the details' other sections say "nothing" the same way); every change ends in a toast. Both chips are the quiet
 * one, and the facts are icon-led (no dot left at a phone line's end).
 *
 * A Stockyard holder can be unassigned here (the engine takes either kind away), but the hub's next offer of its
 * machines gives it back while its Stockyard still assigns the machine to them (server/features/app-link/stockyard.ts):
 * the question says so, and where to change it. An assignment by hand is never touched by Stockyard.
 */
import {
  AddMembersDialog,
  Avatar,
  Badge,
  Button,
  ListRow,
  RowList,
  SectionHeader,
  Stack,
  StateView,
  Text,
  useConfirm,
  useToast,
  type AsyncState,
  type MetaItem,
} from '@cuckcode/ui';
import { useCallback, useId, useMemo, useState } from 'react';
import type {
  DirectoryPerson,
  MachineEntry,
  MachineHolder,
  MachineHolders as HoldersData,
} from '../../../api/contract/index.ts';
import { usePeople } from '../../../app/accounts/queries.ts';
import { errorSentence } from '../../../app/mutation-toast.ts';
import { initialsOf } from '../../../app/shell/account/local-person.ts';
import { pluralForm, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useHolderChanges, useMachineHolders } from './use-holders.ts';

type T = ReturnType<typeof useCopy>;

/** What the hub that offers the machine calls itself, for a Stockyard holder's words. */
const hubOf = (t: T, machine: MachineEntry) =>
  machine.hub?.hubName == null
    ? t('machines.holders.hubUnnamed')
    : t('machines.holders.hub', { name: machine.hub.hubName });

function HolderRow({
  machine,
  holder,
  person,
  pending,
  onUnassign,
}: {
  readonly machine: MachineEntry;
  readonly holder: MachineHolder;
  readonly person: DirectoryPerson | undefined;
  readonly pending: boolean;
  readonly onUnassign: () => void;
}) {
  const t = useCopy();
  const titleId = useId();
  const name = person?.displayName ?? holder.userId;
  const meta: MetaItem[] = [
    { id: 'since', icon: 'clock', label: t('machines.holders.since'), time: holder.assignedAt },
    ...(holder.origin === 'stockyard'
      ? [{ id: 'follows', icon: 'link' as const, label: t('machines.holders.follows', { hub: hubOf(t, machine) }) }]
      : []),
  ];
  return (
    <ListRow
      title={name}
      titleId={titleId}
      {...(person === undefined ? {} : { description: person.email })}
      leading={
        <Avatar
          label={t('machines.holders.person', { value: name })}
          initials={initialsOf(name)}
          tone={person?.disabled === true ? 'neutral' : 'accent'}
          size="sm"
        />
      }
      badges={<Badge tone="neutral">{t(`machines.holders.origin.${holder.origin}`)}</Badge>}
      meta={meta}
      metaSeparator="none"
      trailing={
        <Button variant="ghost" size="sm" loading={pending} aria-describedby={titleId} onClick={onUnassign}>
          {t('machines.holders.unassign.button')}
        </Button>
      }
    />
  );
}

export function MachineHolders({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  const headingId = useId();
  const confirm = useConfirm();
  const toast = useToast();
  const holders = useMachineHolders(machine.id);
  const people = usePeople();
  const { assign, unassign } = useHolderChanges(machine.id);
  const [assigning, setAssigning] = useState(false);
  const byId = useMemo(
    () => new Map((people.data?.people ?? []).map((person) => [person.id, person] as const)),
    [people.data],
  );
  const { refetch } = holders;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const nameOf = (userId: string): string => byId.get(userId)?.displayName ?? userId;
  const read = toAsyncState({ status: holders.status, data: holders.data, error: holders.error }, retry);
  // Their names are this app's people: the list waits for them (a failed read leaves the ids) rather than show ids first.
  const state: AsyncState<HoldersData> = read.status === 'success' && people.isPending ? { status: 'loading' } : read;

  const unassignOne = (holder: MachineHolder) => {
    const name = nameOf(holder.userId);
    void confirm({
      title: t('machines.holders.unassign.title', { machine: machine.name, name }),
      description:
        holder.origin === 'stockyard'
          ? t('machines.holders.unassign.stockyard', { hub: hubOf(t, machine) })
          : t('machines.holders.unassign.description'),
      confirmLabel: t('machines.holders.unassign.confirm'),
      tone: 'danger',
    }).then((yes) => {
      if (!yes) return;
      unassign.mutate(holder.userId, {
        onSuccess: () => {
          toast.show({ tone: 'success', title: t('machines.holders.unassign.done', { machine: machine.name, name }) });
        },
        onError: (error) => {
          toast.show({
            tone: 'danger',
            title: t('machines.holders.unassign.failed', { name }),
            description: errorSentence(error),
          });
        },
      });
    });
  };

  return (
    <Stack gap="3" as="section" aria-labelledby={headingId}>
      <SectionHeader
        level={3}
        id={headingId}
        title={t('machines.holders.title')}
        description={t('machines.holders.description')}
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon="invite"
            onClick={() => {
              setAssigning(true);
            }}
          >
            {t('machines.holders.assign.button')}
          </Button>
        }
      />
      <StateView
        state={state}
        label={t('machines.holders.regionLabel', { machine: machine.name })}
        errorTitle={t('machines.holders.errorTitle')}
      >
        {(data) =>
          data.holders.length === 0 ? (
            // Empty: a quiet line, as the details' other sections say they hold nothing (not a page's empty state).
            <Stack gap="0.5">
              <Text size="sm" weight="medium">
                {t('machines.holders.empty.title')}
              </Text>
              <Text size="sm" tone="subtle">
                {t('machines.holders.empty.description')}
              </Text>
            </Stack>
          ) : (
            <RowList label={t('machines.holders.listLabel', { machine: machine.name })}>
              {data.holders.map((holder) => (
                <HolderRow
                  key={holder.userId}
                  machine={machine}
                  holder={holder}
                  person={byId.get(holder.userId)}
                  pending={unassign.isPending && unassign.variables === holder.userId}
                  onUnassign={() => {
                    unassignOne(holder);
                  }}
                />
              ))}
            </RowList>
          )
        }
      </StateView>
      {assigning ? (
        <AssignDialog
          machine={machine}
          held={new Set((holders.data?.holders ?? []).map((holder) => holder.userId))}
          people={people.data?.people ?? []}
          loading={people.isPending}
          peopleError={people.isError ? errorSentence(people.error) : null}
          pending={assign.isPending}
          error={assign.isError ? errorSentence(assign.error) : null}
          onAssign={(ids) => {
            assign.mutate(ids, {
              onSuccess: () => {
                setAssigning(false);
                toast.show({
                  tone: 'success',
                  title: t(`machines.holders.assign.done.${pluralForm(ids.length)}`, {
                    machine: machine.name,
                    name: nameOf(ids[0] ?? ''),
                    count: ids.length,
                  }),
                });
              },
            });
          }}
          onClose={() => {
            setAssigning(false);
          }}
        />
      ) : null}
    </Stack>
  );
}

/** Picks people of this app to assign the machine to: not disabled, not an admin (they hold it), not holding it yet. */
function AssignDialog({
  machine,
  held,
  people,
  loading,
  peopleError,
  pending,
  error,
  onAssign,
  onClose,
}: {
  readonly machine: MachineEntry;
  readonly held: ReadonlySet<string>;
  readonly people: readonly DirectoryPerson[];
  readonly loading: boolean;
  readonly peopleError: ReturnType<typeof errorSentence> | null;
  readonly pending: boolean;
  readonly error: ReturnType<typeof errorSentence> | null;
  readonly onAssign: (ids: readonly string[]) => void;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const [query, setQuery] = useState('');
  const candidates = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return people
      .filter((person) => !person.disabled && !person.admin && !held.has(person.id))
      .filter(
        (person) =>
          needle === '' ||
          person.displayName.toLocaleLowerCase().includes(needle) ||
          person.email.toLocaleLowerCase().includes(needle),
      )
      .map((person) => ({ id: person.id, name: person.displayName, detail: person.email }));
  }, [held, people, query]);
  return (
    <AddMembersDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('machines.holders.assign.title', { machine: machine.name })}
      description={t('machines.holders.assign.description')}
      people={{
        label: t('machines.holders.assign.peopleLabel'),
        people: candidates,
        onQueryChange: setQuery,
        loading,
        // No role: an assignment is one kind (by hand); the picker shows the people and Assign only.
        roles: [],
        defaultRoleId: 'manual',
        onSubmit: (submission) => {
          onAssign(submission.ids);
        },
        pending,
        error: error ?? peopleError,
        submitLabel: t('machines.holders.assign.submit'),
      }}
    />
  );
}
