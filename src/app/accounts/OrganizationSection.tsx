/**
 * Settings › Organization (accounts phase 2f; offered to whoever runs the organization this device acts in, and to
 * this app's admins: src/app/shell/settings-sections.ts). For a shared organization the person may manage: its name and
 * their role, then its members in a MemberTable (initials, name, email, role, a Disabled chip), each role a Select
 * among the fixed roles. Only an owner of it (or one of this app's admins) gives or takes the owner role, its last owner
 * stays, and nobody changes or removes themselves here, so those rows are fixed. "Add members" picks people of this
 * app (AddMembersDialog over `listPeople`: neither disabled nor members yet) with one role; Remove is confirmed, and
 * so is making someone an owner. This app's admins also get "New organization" (a name): once it is made, they are
 * offered to switch to it (src/app/shell/account/account-choice.ts, which reloads the app in it); in their personal
 * organization that is all the section holds. Every change ends in a toast; a refusal says the catalog's sentence.
 *
 * Accounts phase 5: a business's organisation (one an AutoHUB's directory made: MyOrganization.hub) says "From <hub>":
 * its members come from AutoHUB, which adds the business's people with their role. Those members (`fromHub`) are
 * marked "From AutoHUB" and are neither removed nor given another role here, since the hub's next directory would undo
 * it (a removed one comes back, a changed role goes back), as the note says; people added here by hand are as before.
 *
 * On a phone (compact) the members are a list, not a table: each row the person's initials, name and email, a quiet
 * line of icon-led facts (a fixed role, "From AutoHUB"), and at its end the role's Select and the menu where they may
 * change. The table drops its Actions column when no member has an action.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import type {
  BuiltInRoleId,
  MyOrganization,
  OrganizationMember,
  OrganizationMemberList,
} from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  AddMembersDialog,
  Badge,
  Button,
  Callout,
  Divider,
  EmptyState,
  FieldsDialog,
  IconTile,
  Inline,
  MemberTable,
  Spinner,
  Stack,
  StateView,
  Text,
  useConfirm,
  useToast,
  type DataTableColumn,
  type MenuItemSpec,
  type SelectOption,
} from '@cuckcode/ui';
import { errorSentence } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { useAccountAccess } from '../shell/account/account-access.ts';
import { chooseAccount, type Reload } from '../shell/account/account-choice.ts';
import { useLocalPerson } from '../shell/account/local-person.ts';
import { MY_ORGANIZATIONS_QUERY_KEY, useMyOrganizations } from '../shell/account/my-organizations.ts';
import { pluralForm, toAsyncState, useShellLayout } from '../shell/index.ts';
import type { MemberLine } from './MemberList.tsx';
import { membersQueryKey, roleName, ROLES, useKeepMembers, useMembers, usePeople } from './queries.ts';

/** The new-organization form's field ids. */
const NEW_ORGANIZATION_FIELDS = 'new-organization';

/** The phone's list of members: its own chunk (ListRow and MetaLine, about 5 kB the table never needs). */
const MemberList = lazy(() => import('./MemberList.tsx').then((module) => ({ default: module.MemberList })));

export function OrganizationSection({ reload }: { readonly reload?: Reload }) {
  const t = useCopy();
  const organizations = useMyOrganizations();
  const access = useAccountAccess();
  const { refetch } = organizations;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState(
        { status: organizations.status, data: organizations.data, error: organizations.error },
        retry,
      )}
      label={t('shell.accounts.organization')}
      errorTitle={t('accounts.organization.errorTitle')}
    >
      {(list) => (
        <Stack gap="5">
          {access.manages === null ? null : <Members organization={access.manages} appAdmin={access.appAdmin} />}
          {access.appAdmin ? (
            <NewOrganization personal={access.manages === null} currentId={list.currentId} reload={reload} />
          ) : null}
        </Stack>
      )}
    </StateView>
  );
}

/** The organization's name and the person's role in it, then its members. */
function Members({ organization, appAdmin }: { readonly organization: MyOrganization; readonly appAdmin: boolean }) {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useLocalPerson().data?.id ?? null;
  const compact = useShellLayout().layout === 'compact';
  const members = useMembers(organization.id);
  const keep = useKeepMembers(organization.id);
  const [adding, setAdding] = useState(false);
  const name = organization.name;
  // Only an owner of it, or one of this app's admins, gives or takes the owner role.
  const ownerRights = organization.roleId === 'owner' || appAdmin;
  const { refetch } = members;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const refused = (title: ReturnType<typeof t>) => (error: unknown) => {
    toast.show({ tone: 'danger', title, description: errorSentence(error) });
    void queryClient.invalidateQueries({ queryKey: membersQueryKey(organization.id) });
  };

  const changeRole = useMutation({
    mutationFn: ({ member, roleId }: { readonly member: OrganizationMember; readonly roleId: BuiltInRoleId }) =>
      api.updateOrganizationMember(organization.id, member.userId, { roleId }),
    onSuccess: (list: OrganizationMemberList, { member, roleId }) => {
      keep(list);
      toast.show({
        tone: 'success',
        title: t('accounts.organization.done.role', { name: member.displayName, role: roleName(t, roleId) }),
      });
    },
  });
  const remove = useMutation({
    mutationFn: (member: OrganizationMember) => api.removeOrganizationMember(organization.id, member.userId),
    onSuccess: (list: OrganizationMemberList, member) => {
      keep(list);
      toast.show({
        tone: 'success',
        title: t('accounts.organization.done.removed', { name: member.displayName, organization: name }),
      });
    },
  });

  const roleOptions = useMemo<SelectOption<string>[]>(
    () =>
      (ownerRights ? ROLES : ROLES.filter((role) => role !== 'owner')).map((role) => ({
        value: role,
        label: roleName(t, role),
      })),
    [ownerRights, t],
  );

  const addButton = (
    <Button
      variant="primary"
      icon="invite"
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('accounts.organization.add')}
    </Button>
  );

  return (
    <Stack gap="4">
      <Inline gap="3" align="center">
        <IconTile icon="org" tone="accent" />
        <Stack gap="0.5">
          <Text weight="semibold">{t('accounts.data', { value: name })}</Text>
          <Text size="sm" tone="muted">
            {t('accounts.organization.yourRole', { role: roleName(t, organization.roleId) })}
          </Text>
        </Stack>
      </Inline>
      <Text size="sm" tone="muted">
        {t('accounts.organization.intro', { name })}
      </Text>
      {organization.hub == null ? null : (
        <Callout
          tone="neutral"
          icon="link"
          title={t('accounts.organization.hub.title', { hub: organization.hub.hubName })}
        >
          {t('accounts.organization.hub.description', { hub: organization.hub.hubName })}
        </Callout>
      )}
      <StateView
        state={toAsyncState({ status: members.status, data: members.data, error: members.error }, retry)}
        label={t('accounts.organization.regionLabel', { name })}
        errorTitle={t('accounts.organization.errorTitle')}
        isEmpty={(data) => data.members.every((member) => member.userId === me)}
        empty={{
          icon: 'invite',
          title: t('accounts.organization.empty.title'),
          description: t('accounts.organization.empty.description', { name }),
          action: addButton,
        }}
      >
        {(data) => {
          const owners = data.members.filter((member) => member.roleId === 'owner').length;
          /**
           * Fixed: yourself, an owner without the right to change owners, the last owner, and a member its AutoHUB
           * gave (its next directory would undo a change: accounts phase 5).
           */
          const fixed = (member: OrganizationMember): boolean =>
            member.userId === me ||
            member.fromHub === true ||
            (member.roleId === 'owner' && (!ownerRights || owners === 1));
          const lines: MemberLine[] = data.members.map((member) => ({
            id: member.userId,
            name: member.displayName,
            email: member.userId === me ? t('accounts.organization.you', { email: member.email }) : member.email,
            roleId: member.roleId,
            roleName: roleName(t, member.roleId),
            member,
          }));
          const status: DataTableColumn<MemberLine>[] = data.members.some((member) => member.disabled)
            ? [
                {
                  id: 'status',
                  header: t('accounts.organization.status'),
                  cell: (line) =>
                    line.member.disabled ? <Badge tone="warning">{t('accounts.organization.disabled')}</Badge> : null,
                },
              ]
            : [];
          // Accounts phase 5: where its AutoHUB gave memberships, which ones (the others were added here).
          const source: DataTableColumn<MemberLine>[] = data.members.some((member) => member.fromHub === true)
            ? [
                {
                  id: 'source',
                  header: t('accounts.organization.hub.column'),
                  cell: (line) =>
                    line.member.fromHub === true ? (
                      <Badge tone="neutral">{t('accounts.organization.hub.badge')}</Badge>
                    ) : null,
                },
              ]
            : [];
          const actionsOf = (line: MemberLine): MenuItemSpec[] =>
            fixed(line.member)
              ? []
              : [
                  {
                    id: 'remove',
                    label: t('accounts.organization.remove', { organization: name }),
                    icon: 'trash',
                    danger: true,
                    onSelect: () => {
                      void confirm({
                        title: t('accounts.organization.confirmRemove.title', {
                          name: line.name,
                          organization: name,
                        }),
                        description: t('accounts.organization.confirmRemove.description', { organization: name }),
                        confirmLabel: t('accounts.organization.confirmRemove.confirm'),
                        tone: 'danger',
                      }).then((yes) => {
                        if (yes) {
                          remove.mutate(line.member, {
                            onError: refused(t('accounts.organization.failed.remove', { name: line.name })),
                          });
                        }
                      });
                    },
                  },
                ];
          const onRole = (line: MemberLine, roleId: string) => {
            const role = roleId as BuiltInRoleId;
            const run = () => {
              changeRole.mutate(
                { member: line.member, roleId: role },
                { onError: refused(t('accounts.organization.failed.role', { name: line.name })) },
              );
            };
            if (role !== 'owner') {
              run();
              return;
            }
            void confirm({
              title: t('accounts.organization.confirmOwner.title', { name: line.name, organization: name }),
              description: t('accounts.organization.confirmOwner.description', { organization: name }),
              confirmLabel: t('accounts.organization.confirmOwner.confirm'),
            }).then((yes) => {
              if (yes) run();
            });
          };
          // No member with an action: no Actions column (an empty one only takes room).
          const anyActions = lines.some((line) => actionsOf(line).length > 0);
          return (
            <Stack gap="3">
              <Inline justify="end">{addButton}</Inline>
              {compact ? (
                <Suspense fallback={<Spinner label={t('accounts.organization.regionLabel', { name })} />}>
                  <MemberList
                    label={t('accounts.organization.tableLabel', { name })}
                    lines={lines}
                    roles={roleOptions}
                    fixed={(line) => fixed(line.member)}
                    onRole={onRole}
                    actionsOf={actionsOf}
                  />
                </Suspense>
              ) : (
                <MemberTable<MemberLine>
                  label={t('accounts.organization.tableLabel', { name })}
                  members={lines}
                  columns={['member', 'role']}
                  extraColumns={[...source, ...status]}
                  roles={{ options: roleOptions, canChange: (line) => !fixed(line.member), onChange: onRole }}
                  {...(anyActions ? { rowActions: actionsOf } : {})}
                />
              )}
            </Stack>
          );
        }}
      </StateView>
      {adding && members.data !== undefined ? (
        <AddMembers
          organization={organization}
          members={members.data.members}
          roles={roleOptions}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Stack>
  );
}

/** Adds people of this app (neither disabled nor members yet) with one role. */
function AddMembers({
  organization,
  members,
  roles,
  onClose,
}: {
  readonly organization: MyOrganization;
  readonly members: readonly OrganizationMember[];
  readonly roles: readonly SelectOption<string>[];
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const keep = useKeepMembers(organization.id);
  const people = usePeople();
  const [query, setQuery] = useState('');
  const name = organization.name;
  const candidates = useMemo(() => {
    const taken = new Set(members.map((member) => member.userId));
    const needle = query.trim().toLocaleLowerCase();
    return (people.data?.people ?? [])
      .filter((person) => !person.disabled && !taken.has(person.id))
      .filter(
        (person) =>
          needle === '' ||
          person.displayName.toLocaleLowerCase().includes(needle) ||
          person.email.toLocaleLowerCase().includes(needle),
      )
      .map((person) => ({ id: person.id, name: person.displayName, detail: person.email }));
  }, [members, people.data, query]);
  const add = useMutation({
    mutationFn: async ({ ids, roleId }: { readonly ids: readonly string[]; readonly roleId: string }) => {
      let list: OrganizationMemberList | null = null;
      // One at a time: each answer is the members it leaves, the last one all of them.
      for (const userId of ids) {
        list = await api.addOrganizationMember(organization.id, { userId, roleId: roleId as BuiltInRoleId });
      }
      return list;
    },
    onSuccess: (list, { ids }) => {
      if (list !== null) keep(list);
      const first = list?.members.find((member) => member.userId === ids[0])?.displayName ?? '';
      toast.show({
        tone: 'success',
        title: t(`accounts.organization.done.added.${pluralForm(ids.length)}`, {
          name: first,
          count: ids.length,
          organization: name,
        }),
      });
      onClose();
    },
    onError: () => {
      // Some may have been added before the refusal: the table asks again.
      void queryClient.invalidateQueries({ queryKey: membersQueryKey(organization.id) });
    },
  });
  const error = add.isError ? errorSentence(add.error) : people.isError ? errorSentence(people.error) : null;
  return (
    <AddMembersDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('accounts.organization.addDialog.title', { name })}
      description={t('accounts.organization.addDialog.description')}
      people={{
        label: t('accounts.organization.addDialog.peopleLabel'),
        people: candidates,
        onQueryChange: setQuery,
        loading: people.isPending,
        roles,
        defaultRoleId: 'member',
        onSubmit: (submission) => {
          add.mutate(submission);
        },
        pending: add.isPending,
        error,
        submitLabel: t('accounts.organization.addDialog.submit'),
      }}
    />
  );
}

/**
 * This app's admins make organizations: in their personal one it is what the section holds; in a shared one it
 * follows the members. Once made, they are offered to switch to it.
 */
function NewOrganization({
  personal,
  currentId,
  reload,
}: {
  readonly personal: boolean;
  readonly currentId: string | null;
  readonly reload: Reload | undefined;
}) {
  const t = useCopy();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: (name: string) => api.createOrganization({ name }),
    onSuccess: (organization) => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: MY_ORGANIZATIONS_QUERY_KEY });
      const name = organization.name;
      void confirm({
        title: t('accounts.organization.created.title', { name }),
        description: t('accounts.organization.created.description'),
        confirmLabel: t('accounts.organization.created.confirm', { name }),
        cancelLabel: t('accounts.organization.created.cancel'),
      }).then((yes) => {
        if (yes) chooseAccount(organization, currentId, reload);
      });
    },
    onError: (error) => {
      toast.show({
        tone: 'danger',
        title: t('accounts.organization.create.failed'),
        description: errorSentence(error),
      });
    },
  });
  const button = (
    <Button
      variant={personal ? 'primary' : 'secondary'}
      icon="plus"
      onClick={() => {
        setOpen(true);
      }}
    >
      {t('accounts.organization.create.action')}
    </Button>
  );
  return (
    <>
      {personal ? (
        <EmptyState
          icon="org"
          title={t('accounts.organization.personal.title')}
          description={t('accounts.organization.personal.description')}
          action={button}
        />
      ) : (
        <Stack gap="4">
          <Divider />
          <Inline justify="start">{button}</Inline>
        </Stack>
      )}
      {open ? (
        <FieldsDialog<'name'>
          idPrefix={NEW_ORGANIZATION_FIELDS}
          title={t('accounts.organization.create.title')}
          description={t('accounts.organization.create.description')}
          submitLabel={t('accounts.organization.create.submit')}
          fields={[
            { key: 'name', label: t('accounts.organization.create.name'), required: t('accounts.errors.nameMissing') },
          ]}
          pending={create.isPending}
          onSubmit={(values) => {
            create.mutate(values.name.trim());
          }}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

export const Component = () => <OrganizationSection />;
