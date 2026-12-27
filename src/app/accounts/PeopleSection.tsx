/**
 * Settings › People (accounts phase 2f; offered to this app's admins: src/app/shell/settings-sections.ts): everyone who
 * can sign in, each a row with their initials, name and email and what they are (Owner, Admin, Disabled, You), and a
 * menu of what the engine allows for them: a new password, admin or not, disabled or not. The install's owner is
 * always an enabled admin and nobody disables or demotes themselves (your own password is Settings › Sign-in
 * methods), so those rows have no menu. "Add person" opens a dialog (./AddPersonDialog.tsx). Disabling and making an
 * admin are confirmed; every change ends in a toast, and a refusal in the catalog's sentence for its code. Under each
 * name, quietly, how they sign in (accounts phase 4a: the engine's `signIn`, for this app's admins): Password, AutoHUB.
 *
 * Accounts phase 5: beside what they are, a chip per AutoHUB they come from (`DirectoryPerson.hubs`, "Home Lab ·
 * AutoHUB"), and under their name, quietly, the machines assigned to them as a compact list (GET
 * /v1/machines/people/:userId, each row its own read: "Machines…", "No machines", or
 * their names); an admin's row says "Every machine" and asks nothing (an admin uses every machine).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import type { DirectoryPerson, UpdatePersonRequest } from '../../api/contract/index.ts';
import { LOCALE, useCopy } from '../../copy/index.ts';
import {
  Avatar,
  Badge,
  Button,
  Inline,
  ListRow,
  Menu,
  RowList,
  Stack,
  StateView,
  Text,
  useConfirm,
  useToast,
  type MenuItemSpec,
  type MetaItem,
} from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { initialsOf, useLocalPerson } from '../shell/account/local-person.ts';
import { pluralForm, toAsyncState } from '../shell/index.ts';
import { AddPersonDialog } from './AddPersonDialog.tsx';
import { keepPerson, usePeople, usePersonMachines } from './queries.ts';
import { ResetPasswordDialog } from './ResetPasswordDialog.tsx';

interface PersonChange {
  readonly person: DirectoryPerson;
  readonly body: UpdatePersonRequest;
}

/** What a change did, for its toast. */
function doneKey(body: UpdatePersonRequest) {
  if (body.disabled === true) return 'accounts.people.done.disabled' as const;
  if (body.disabled === false) return 'accounts.people.done.enabled' as const;
  return body.admin === true
    ? ('accounts.people.done.madeAdmin' as const)
    : ('accounts.people.done.removedAdmin' as const);
}

export function PeopleSection() {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useLocalPerson().data?.id ?? null;
  const people = usePeople();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<DirectoryPerson | null>(null);
  const change = useMutation({
    mutationFn: ({ person, body }: PersonChange) => api.updatePerson(person.id, body),
    onSuccess: (person, { body }) => {
      keepPerson(queryClient, person);
      toast.show({ tone: 'success', title: t(doneKey(body), { name: person.displayName }) });
    },
    onError: (error, { person }) => {
      toast.show({
        tone: 'danger',
        title: t('accounts.people.failed.change', { name: person.displayName }),
        description: errorSentence(error),
      });
    },
  });
  const { refetch } = people;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  /** Asks first, then changes (a destructive or far-reaching change). */
  const confirmed = (question: Parameters<typeof confirm>[0], next: PersonChange) => {
    void confirm(question).then((yes) => {
      if (yes) change.mutate(next);
    });
  };

  const actionsOf = (person: DirectoryPerson): MenuItemSpec[] => {
    if (person.owner || person.id === me) return [];
    const name = person.displayName;
    return [
      {
        id: 'password',
        label: t('accounts.people.actions.resetPassword'),
        icon: 'security',
        onSelect: () => {
          setResetting(person);
        },
      },
      person.admin
        ? {
            id: 'admin',
            label: t('accounts.people.actions.removeAdmin'),
            icon: 'role',
            onSelect: () => {
              change.mutate({ person, body: { admin: false } });
            },
          }
        : {
            id: 'admin',
            label: t('accounts.people.actions.makeAdmin'),
            icon: 'role',
            onSelect: () => {
              confirmed(
                {
                  title: t('accounts.people.confirmAdmin.title', { name }),
                  description: t('accounts.people.confirmAdmin.description'),
                  confirmLabel: t('accounts.people.confirmAdmin.confirm'),
                },
                { person, body: { admin: true } },
              );
            },
          },
      { id: 'separator', separator: true },
      person.disabled
        ? {
            id: 'enable',
            label: t('accounts.people.actions.enable'),
            icon: 'check',
            onSelect: () => {
              change.mutate({ person, body: { disabled: false } });
            },
          }
        : {
            id: 'disable',
            label: t('accounts.people.actions.disable'),
            icon: 'block',
            danger: true,
            onSelect: () => {
              confirmed(
                {
                  title: t('accounts.people.confirmDisable.title', { name }),
                  description: t('accounts.people.confirmDisable.description'),
                  confirmLabel: t('accounts.people.confirmDisable.confirm'),
                  tone: 'danger',
                },
                { person, body: { disabled: true } },
              );
            },
          },
    ];
  };

  const addButton = (
    <Button
      variant="primary"
      icon="plus"
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('accounts.people.add')}
    </Button>
  );

  return (
    <Stack gap="4">
      <Text size="sm" tone="muted">
        {t('accounts.people.intro')}
      </Text>
      <StateView
        state={toAsyncState({ status: people.status, data: people.data, error: people.error }, retry)}
        label={t('accounts.people.regionLabel')}
        errorTitle={t('accounts.people.errorTitle')}
        isEmpty={(data) => data.people.every((person) => person.id === me)}
        empty={{
          icon: 'routePeople',
          title: t('accounts.people.empty.title'),
          description: t('accounts.people.empty.description'),
          action: addButton,
        }}
      >
        {(data) => (
          <Stack gap="3">
            <Inline justify="end">{addButton}</Inline>
            <RowList label={t('accounts.people.listLabel')}>
              {data.people.map((person) => (
                <PersonRow key={person.id} person={person} me={person.id === me} actions={actionsOf(person)} />
              ))}
            </RowList>
          </Stack>
        )}
      </StateView>
      {adding ? (
        <AddPersonDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {resetting === null ? null : (
        <ResetPasswordDialog
          person={resetting}
          onClose={() => {
            setResetting(null);
          }}
        />
      )}
    </Stack>
  );
}

/** How a person signs in, as quiet facts under their name (none when the engine did not say). */
function signInMeta(t: ReturnType<typeof useCopy>, person: DirectoryPerson): MetaItem[] {
  const methods = person.signIn;
  if (methods === undefined) return [];
  const count = methods.autohubLinks;
  return [
    ...(methods.password
      ? [
          {
            id: 'password',
            icon: 'apiKey',
            label: t('accounts.people.methods.password'),
            accessibleLabel: t('accounts.people.methods.passwordLabel'),
          } as const,
        ]
      : []),
    ...(count > 0
      ? [
          {
            id: 'autohub',
            icon: 'link',
            label: t(`accounts.people.methods.autohub.${pluralForm(count)}`, { count }),
            accessibleLabel: t(`accounts.people.methods.autohubLabel.${pluralForm(count)}`, { count }),
          } as const,
        ]
      : []),
  ];
}

const NAMES = new Intl.ListFormat(LOCALE, { style: 'short', type: 'unit' });

/**
 * The machines assigned to a person, as one quiet fact (each of its four states); an admin's: every machine. None from
 * an engine that does not say how people sign in (older than accounts phase 4a, so without assignments either): it is
 * not asked.
 */
function useMachinesMeta(t: ReturnType<typeof useCopy>, person: DirectoryPerson): MetaItem | null {
  const known = person.signIn !== undefined;
  const machines = usePersonMachines(person.id, known && !person.admin);
  return useMemo((): MetaItem | null => {
    const base = { id: 'machines', icon: 'server' } as const;
    if (!known) return null;
    if (person.admin)
      return {
        ...base,
        label: t('accounts.people.machines.admin'),
        accessibleLabel: t('accounts.people.machines.adminLabel'),
      };
    if (machines.isPending)
      return {
        ...base,
        label: t('accounts.people.machines.loading'),
        accessibleLabel: t('accounts.people.machines.loadingLabel'),
      };
    if (machines.isError) return { ...base, label: t('accounts.people.machines.failed'), tone: 'warning' };
    const list = machines.data.machines;
    if (list.length === 0)
      return {
        ...base,
        label: t('accounts.people.machines.none'),
        accessibleLabel: t('accounts.people.machines.noneLabel'),
      };
    const names = NAMES.format(list.map((machine) => machine.name));
    return {
      ...base,
      label: t('accounts.people.machines.list', { names }),
      accessibleLabel: t(`accounts.people.machines.listLabel.${pluralForm(list.length)}`, {
        count: list.length,
        names,
      }),
    };
  }, [known, machines.data, machines.isError, machines.isPending, person.admin, t]);
}

/** One person: initials, name, email, how they sign in, what they are, and their menu (none: nothing may change). */
function PersonRow({
  person,
  me,
  actions,
}: {
  readonly person: DirectoryPerson;
  readonly me: boolean;
  readonly actions: readonly MenuItemSpec[];
}) {
  const t = useCopy();
  const name = person.displayName;
  const badges = [
    ...(person.owner ? [{ id: 'owner', tone: 'accent', label: t('accounts.people.badges.owner') } as const] : []),
    ...(person.admin && !person.owner
      ? [{ id: 'admin', tone: 'accent', label: t('accounts.people.badges.admin') } as const]
      : []),
    ...(person.disabled
      ? [{ id: 'disabled', tone: 'warning', label: t('accounts.people.badges.disabled') } as const]
      : []),
    ...(me ? [{ id: 'you', tone: 'neutral', label: t('accounts.people.badges.you') } as const] : []),
    ...(person.hubs ?? []).map(
      (hub) =>
        ({ id: `hub-${hub.linkId}`, tone: 'neutral', label: t('accounts.people.hub', { name: hub.hubName }) }) as const,
    ),
  ];
  const machines = useMachinesMeta(t, person);
  const meta = [...signInMeta(t, person), ...(machines === null ? [] : [machines])];
  return (
    <ListRow
      title={name}
      description={person.email}
      // Each fact led by its icon and spaced apart: a phone's wrapped line never ends in a dot.
      {...(meta.length === 0 ? {} : { meta, metaSeparator: 'none' as const })}
      leading={
        <Avatar
          label={t('accounts.data', { value: name })}
          initials={initialsOf(name)}
          tone={person.disabled ? 'neutral' : 'accent'}
        />
      }
      {...(badges.length === 0
        ? {}
        : {
            badges: (
              <Inline gap="1" wrap>
                {badges.map((badge) => (
                  <Badge key={badge.id} tone={badge.tone}>
                    {badge.label}
                  </Badge>
                ))}
              </Inline>
            ),
          })}
      {...(actions.length === 0
        ? {}
        : {
            trailing: (
              <Menu label={t('accounts.people.actions.label', { name })} icon="more" items={actions} align="end" />
            ),
          })}
    />
  );
}

export const Component = PeopleSection;
