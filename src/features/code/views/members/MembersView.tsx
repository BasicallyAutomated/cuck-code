/**
 * The project's members (A1.3; src/api/contract/project-members.ts): the people a project is shared with, from any
 * organisation, oldest first. Any project may be shared, a personal one too, in local mode as on a server
 * (2026-12-04, accounts phase 3c). Someone who may change the project shares it with people picked from a list
 * (`listShareablePeople`: everyone here who is not its owner or a member yet, in an AddMembersDialog) or by the address
 * of their account, and removes anyone (confirmed); any member may leave (confirmed). The server decides every one of
 * these (an outsider gets `not_found`); this only hides what it refuses. Whose project it is leads the list (the
 * person, or the organisation), so a member sees more than themselves. In the side bar's narrow column (on a phone, a
 * sheet: ./PhoneMembers.tsx) a row keeps its action at its end, and the picker's button its label on one line.
 *
 * The walk of accounts phase 3 (a side bar of 150 px): a row's name truncates beside its "You" and its action, and its
 * facts (whose project it is, when they were added) have a quiet line of their own; who may add or remove members is
 * said once (a member's panel ends on it); and on a phone, where the panel is a sheet, what a change did is said in the
 * sheet (its status line, beside the list that shows it), never in a toast over the sheet's own form.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { CodeProject, CodeProjectMember, CodeProjectMemberList } from '../../../../api/contract/index.ts';
import { errorSentence, useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, formatDate, pluralForm, toAsyncState, useShellLayout } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  AddMembersDialog,
  Badge,
  Button,
  Form,
  IconButton,
  Inline,
  MetaLine,
  RowList,
  ScrollArea,
  Stack,
  StateView,
  Text,
  TextField,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';

const membersKey = (projectId: string) => [...CODE_QUERY_KEY, 'members', projectId] as const;
/** Under the members' key: whatever reads the members again reads who is left to pick too. */
const shareableKey = (projectId: string) => [...membersKey(projectId), 'shareable'] as const;

/** The add-by-address field. */
const EMAIL_FIELD = 'project-member-email';

/** Members have one right (open the project and work in it): the picker's one role. */
const MEMBER_ROLE = 'member';

/** The panel: the open project's members. */
export function MembersView() {
  return <ProjectMembers project={useWorkspace().project} />;
}

/** One project's members (the panel's body; tests render it on its own). Every scope takes members. */
export function ProjectMembers({ project }: { readonly project: Pick<CodeProject, 'id' | 'name' | 'scope'> }) {
  const t = useCopy();
  const { api } = useServices();
  const members = useQuery({
    queryKey: membersKey(project.id),
    queryFn: ({ signal }) => api.listCodeProjectMembers(project.id, { signal }),
  });
  return (
    <ScrollArea label={t('projectMembers.label')} focusable>
      <Stack gap="4">
        <Text size="sm" tone="muted">
          {t('projectMembers.intro')}
        </Text>
        <StateView
          state={toAsyncState(members, () => {
            void members.refetch();
          })}
          label={t('projectMembers.regionLabel')}
          errorTitle={t('projectMembers.errorTitle')}
        >
          {(list) => <MemberList list={list} projectName={project.name} scope={project.scope} />}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}

/**
 * A person (or the owning organisation): the name, "You" when it is the viewer, and the row's one action at its end
 * (given the name's id, its description) on one line, where the name truncates and nothing else moves; under it the
 * row's facts on a quiet line of their own, the whole width. Not a ListRow, whose action drops under the text in a
 * column this narrow.
 */
function PersonRow(props: {
  readonly as: 'li' | 'div';
  readonly name: string;
  readonly self: boolean;
  readonly facts: ReactNode;
  readonly action?: ((nameId: string) => ReactNode) | null;
}) {
  const t = useCopy();
  const nameId = useId();
  return (
    <Stack as={props.as} gap="1" paddingBlock="3">
      <Inline gap="2" align="center">
        <Inline gap="2" align="center" grow>
          <Text size="sm" weight="semibold" id={nameId} truncate>
            {props.name}
          </Text>
          {props.self ? <Badge>{t('projectMembers.you')}</Badge> : null}
        </Inline>
        {props.action?.(nameId) ?? null}
      </Inline>
      {props.facts}
    </Stack>
  );
}

function MemberList({
  list,
  projectName,
  scope,
}: {
  readonly list: CodeProjectMemberList;
  readonly projectName: string;
  readonly scope: CodeProject['scope'];
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();
  const fail = useMutationErrorToast();
  const [email, setEmail] = useState('');
  const [picking, setPicking] = useState(false);
  // What a change did: a toast, but on a phone the sheet's status line (a toast there sits over the sheet's form).
  const inSheet = useShellLayout().layout === 'compact';
  const [said, setSaid] = useState<CopyText | null>(null);
  const tell = (title: CopyText, tone?: 'success'): void => {
    if (inSheet) setSaid(title);
    else toast.show({ title, ...(tone === undefined ? {} : { tone }) });
  };
  // Who is left to pick (a manager's only): the picker opens on it, and says so when nobody is.
  const shareable = useQuery({
    queryKey: shareableKey(list.projectId),
    queryFn: ({ signal }) => api.listShareablePeople(list.projectId, { signal }),
    enabled: list.canManage,
  });
  const add = useMutation({
    mutationFn: (address: string) => api.addCodeProjectMember(list.projectId, { email: address }),
    onSuccess: (next) => {
      client.setQueryData(membersKey(list.projectId), next);
      void client.invalidateQueries({ queryKey: shareableKey(list.projectId) });
      const added = next.members.find((member) => !list.members.some((before) => before.userId === member.userId));
      if (added !== undefined) tell(t('projectMembers.added', { name: added.displayName }), 'success');
      setEmail('');
    },
    onError: fail(t('projectMembers.addFailed')),
  });
  const remove = useMutation({
    mutationFn: (member: CodeProjectMember) => api.removeCodeProjectMember(list.projectId, member.userId),
    onSuccess: (_null, member) => {
      const self = member.userId === list.viewerId;
      client.setQueryData<CodeProjectMemberList>(membersKey(list.projectId), (current) =>
        current === undefined
          ? current
          : { ...current, members: current.members.filter((each) => each.userId !== member.userId) },
      );
      void client.invalidateQueries({ queryKey: shareableKey(list.projectId) });
      // Leaving ends the panel (the project goes): that one is a toast everywhere.
      if (self) toast.show({ title: t('projectMembers.left', { project: projectName }) });
      else tell(t('projectMembers.removed', { name: member.displayName }));
      // Leaving may take the project away: the project list is read again.
      if (self) void client.invalidateQueries({ queryKey: CODE_QUERY_KEY });
    },
    onError: fail(t('projectMembers.removeFailed')),
  });
  const ask = (member: CodeProjectMember): void => {
    const self = member.userId === list.viewerId;
    void confirm({
      title: self
        ? t('projectMembers.leaveConfirm', { project: projectName })
        : t('projectMembers.removeConfirm', { name: member.displayName, project: projectName }),
      description: t(self ? 'projectMembers.leaveDescription' : 'projectMembers.removeDescription'),
      confirmLabel: t(self ? 'projectMembers.leave' : 'projectMembers.remove'),
      tone: 'danger',
    }).then((yes) => {
      if (yes) remove.mutate(member);
    });
  };
  return (
    <Stack gap="4">
      {list.owner === null ? null : (
        <PersonRow
          as="div"
          name={list.owner.name}
          self={list.owner.id === list.viewerId}
          facts={
            <MetaLine
              items={[
                { id: 'role', label: t('projectMembers.owner') },
                {
                  id: 'kind',
                  label: t(scope === 'personal' ? 'projectMembers.ownerPerson' : 'projectMembers.ownerOrganization'),
                },
              ]}
            />
          }
        />
      )}
      <RowList
        label={t('projectMembers.listLabel', { project: projectName })}
        isEmpty={list.members.length === 0}
        empty={t('projectMembers.empty')}
      >
        {list.members.map((member) => {
          const self = member.userId === list.viewerId;
          return (
            <PersonRow
              key={member.userId}
              as="li"
              name={member.displayName}
              self={self}
              facts={
                <Text size="xs" tone="muted">
                  {t('projectMembers.addedAt', { date: formatDate(member.addedAt) })}
                </Text>
              }
              action={
                self || list.canManage
                  ? (nameId) => (
                      <IconButton
                        icon={self ? 'signOut' : 'close'}
                        label={t(self ? 'projectMembers.leave' : 'projectMembers.remove')}
                        aria-describedby={nameId}
                        size="sm"
                        variant="ghost"
                        disabled={remove.isPending}
                        onClick={() => {
                          ask(member);
                        }}
                      />
                    )
                  : null
              }
            />
          );
        })}
      </RowList>
      {list.canManage ? (
        <Stack gap="2">
          {shareable.data?.people.length === 0 ? (
            <Text size="sm" tone="muted">
              {t('projectMembers.nobodyToPick')}
            </Text>
          ) : (
            <Button
              variant="primary"
              icon="invite"
              size="sm"
              fullWidth
              onClick={() => {
                setPicking(true);
              }}
            >
              {t('projectMembers.pick')}
            </Button>
          )}
          {picking ? (
            <SharePicker
              projectId={list.projectId}
              projectName={projectName}
              onShared={(title) => {
                tell(title, 'success');
              }}
              onClose={() => {
                setPicking(false);
              }}
            />
          ) : null}
          {inSheet ? (
            <Stack role="status">
              {said === null ? null : (
                <Text size="sm" tone="success">
                  {said}
                </Text>
              )}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
      {list.canManage ? (
        <Form
          label={t('projectMembers.add')}
          onSubmit={() => {
            const address = email.trim();
            if (address !== '') add.mutate(address);
          }}
        >
          <Stack gap="2">
            <TextField
              id={EMAIL_FIELD}
              type="email"
              autoComplete="off"
              label={t('projectMembers.email')}
              description={t('projectMembers.emailHint')}
              placeholder={t('projectMembers.emailPlaceholder')}
              value={email}
              onChange={setEmail}
            />
            <Button type="submit" disabled={add.isPending || email.trim() === ''}>
              {t('projectMembers.add')}
            </Button>
          </Stack>
        </Form>
      ) : (
        <Text size="sm" tone="muted">
          {t('projectMembers.readOnly')}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Shares the project with people picked from everyone here who is not its owner or a member yet
 * (`listShareablePeople`), searched by name or address, one add each (the last answer is the whole list).
 */
function SharePicker({
  projectId,
  projectName,
  onShared,
  onClose,
}: {
  readonly projectId: string;
  readonly projectName: string;
  /** Says what the share did (the panel's toast, or on a phone its sheet's status line). */
  readonly onShared: (title: CopyText) => void;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const people = useQuery({
    queryKey: shareableKey(projectId),
    queryFn: ({ signal }) => api.listShareablePeople(projectId, { signal }),
  });
  const [query, setQuery] = useState('');
  const candidates = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (people.data?.people ?? [])
      .filter(
        (person) =>
          needle === '' ||
          person.displayName.toLocaleLowerCase().includes(needle) ||
          person.email.toLocaleLowerCase().includes(needle),
      )
      .map((person) => ({ id: person.userId, name: person.displayName, detail: person.email }));
  }, [people.data, query]);
  const add = useMutation({
    mutationFn: async (ids: readonly string[]) => {
      let next: CodeProjectMemberList | null = null;
      for (const userId of ids) next = await api.addCodeProjectMember(projectId, { userId });
      return next;
    },
    onSuccess: (next, ids) => {
      if (next !== null) client.setQueryData(membersKey(projectId), next);
      void client.invalidateQueries({ queryKey: shareableKey(projectId) });
      const first = next?.members.find((member) => member.userId === ids[0])?.displayName ?? '';
      onShared(
        t(`projectMembers.shared.${pluralForm(ids.length)}`, {
          name: first,
          count: formatCount(ids.length),
          project: projectName,
        }),
      );
      onClose();
    },
    onError: () => {
      // Some may have been added before the refusal: the members are read again.
      void client.invalidateQueries({ queryKey: membersKey(projectId) });
    },
  });
  const error: CopyText | null = add.isError
    ? errorSentence(add.error)
    : people.isError
      ? errorSentence(people.error)
      : null;
  return (
    <AddMembersDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('projectMembers.pickTitle', { project: projectName })}
      description={t('projectMembers.pickDescription')}
      people={{
        label: t('projectMembers.pickLabel'),
        people: candidates,
        onQueryChange: setQuery,
        loading: people.isPending,
        roles: [{ value: MEMBER_ROLE, label: t('projectMembers.pickRole') }],
        defaultRoleId: MEMBER_ROLE,
        onSubmit: ({ ids }) => {
          add.mutate(ids);
        },
        pending: add.isPending,
        error,
        submitLabel: t('projectMembers.pickSubmit'),
      }}
    />
  );
}
