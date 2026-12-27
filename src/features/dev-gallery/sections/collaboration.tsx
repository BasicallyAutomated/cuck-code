/**
 * The "Collaboration" gallery section (packages/ui/src/Work): the kanban board with task cards (keyboard: Space picks a card
 * up, arrows move it, Space drops), the detail panel with its property list and section headers, delegation (agent
 * run card, review prompt, action bar), comments, the activity feed, members and roles, invitations, the audit log
 * with its filter bar, the share dialog with its copy field, and project cards. Every word is the section's copy
 * (`gallery.collaboration.sample`). Specimens go above the anchor; pnpm component:remove deletes the section again
 * with its last specimen.
 */
import { useState } from 'react';
import type { gallery } from '../../../copy/en/gallery.ts';
import { t } from '../../../copy/index.ts';
import {
  ActionBar,
  ActivityFeed,
  ActivityFeedItem,
  AuditLogView,
  Button,
  CommentComposer,
  CommentItem,
  CommentThread,
  CopyField,
  DescriptionList,
  DetailPanel,
  FilterBar,
  Grid,
  IconButton,
  InviteForm,
  InviteList,
  KanbanBoard,
  MemberTable,
  MetaLine,
  PermissionMatrix,
  PersonCell,
  ProjectCard,
  ReviewPrompt,
  RunCard,
  SectionHeader,
  Select,
  ShareDialog,
  TaskCard,
  type ActivityFeedEntry,
  type AuditRow,
  type DateRange,
  type KanbanItem,
  type KanbanMove,
  type MemberRow,
  type MetaItem,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

type SampleKey = keyof typeof gallery.collaboration.sample;
/** The section's sample words (one copy block the specimens share). */
const s = (key: SampleKey) => t(`gallery.collaboration.sample.${key}`);

const noop = (): void => undefined;

/** Machine values of the specimens (ids, a timestamp, a URL). */
const AT = '2026-09-30T14:20:00.000Z';
const SHARE_URL = 'https://app.example/shared/share-demo';
const PERMISSION = {
  view: 'projects.view',
  edit: 'tasks.edit',
  invite: 'members.invite',
  manage: 'members.manage',
} as const;
const ROLE = { owner: 'owner', admin: 'admin', member: 'member', guest: 'guest' } as const;

interface SampleTask extends KanbanItem {
  readonly key: SampleKey;
  readonly agent: boolean;
}

function sampleTasks(): SampleTask[] {
  return [
    { id: 't1', columnId: 'todo', label: s('task1'), key: 'key1', agent: false },
    { id: 't2', columnId: 'todo', label: s('task2'), key: 'key2', agent: false },
    { id: 't3', columnId: 'doing', label: s('task3'), key: 'key3', agent: false },
    { id: 't4', columnId: 'review', label: s('task4'), key: 'key4', agent: true },
  ];
}

const taskMeta = (): MetaItem[] => [
  { id: 'due', icon: 'calendar', label: s('due') },
  { id: 'comments', icon: 'message', label: s('comments'), accessibleLabel: s('commentsLong') },
];

const sam = () => ({ label: s('assignedSam'), initials: s('samInitials') });
const scribe = () => ({ label: s('assignedAgent'), icon: 'agent' as const });

/** The specimen's own reorder (a page would send the move to the server). */
function applyMove(current: readonly SampleTask[], move: KanbanMove): SampleTask[] {
  const moving = current.find((item) => item.id === move.itemId);
  if (!moving) return [...current];
  const rest = current.filter((item) => item.id !== move.itemId);
  const anchor = rest.filter((item) => item.columnId === move.toColumnId)[move.toIndex];
  const at = anchor === undefined ? rest.length : rest.indexOf(anchor);
  return [...rest.slice(0, at), { ...moving, columnId: move.toColumnId }, ...rest.slice(at)];
}

function Board() {
  const [items, setItems] = useState(sampleTasks);
  return (
    <KanbanBoard
      label={s('board')}
      columns={[
        {
          id: 'todo',
          title: s('todo'),
          actions: <IconButton icon="plus" label={s('addTask')} size="sm" variant="ghost" />,
        },
        { id: 'doing', title: s('doing') },
        { id: 'review', title: s('review') },
        { id: 'done', title: s('done') },
      ]}
      items={items}
      onMove={(move) => {
        setItems((current) => applyMove(current, move));
      }}
      onOpen={noop}
      renderCard={(item) => (
        <TaskCard
          itemKey={s(item.key)}
          title={item.label}
          meta={taskMeta()}
          assignee={item.agent ? scribe() : sam()}
          {...(item.agent ? { badges: [{ id: 'p', label: s('high'), tone: 'warning' as const }] } : {})}
        />
      )}
    />
  );
}

const members = (): MemberRow[] => [
  {
    id: 'm1',
    name: s('robin'),
    email: s('robinEmail'),
    roleId: ROLE.owner,
    roleName: s('owner'),
    joinedAt: AT,
    lastActiveAt: AT,
  },
  {
    id: 'm2',
    name: s('sam'),
    email: s('samEmail'),
    roleId: ROLE.admin,
    roleName: s('admin'),
    joinedAt: AT,
    lastActiveAt: null,
  },
];

const audit = (): AuditRow[] => [
  { id: 'a1', at: AT, actorName: s('robin'), action: s('roleChanged'), target: s('mateo'), ipAddress: s('ip') },
  { id: 'a2', at: AT, actorName: s('sam'), action: s('invitedAction'), target: s('dana'), ipAddress: null },
];

const activity = (): ActivityFeedEntry[] => [
  {
    id: 'e1',
    actor: { label: s('sam'), initials: s('samInitials') },
    summary: s('movedSentence'),
    at: AT,
    icon: 'board',
  },
  { id: 'e2', actor: scribe(), summary: s('reviewSentence'), at: AT, icon: 'review' },
];

function Share() {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState('view');
  const [shared, setShared] = useState(true);
  return (
    <>
      <Button
        icon="share"
        onClick={() => {
          setOpen(true);
        }}
      >
        {s('shareTitle')}
      </Button>
      <ShareDialog
        open={open}
        onOpenChange={setOpen}
        title={s('shareTitle')}
        link={shared ? { url: SHARE_URL, meta: [{ id: 'views', icon: 'viewing', label: s('views') }] } : null}
        choices={[
          {
            label: s('access'),
            value: access,
            onChange: setAccess,
            options: [
              { value: 'view', label: s('view'), description: s('viewHint') },
              { value: 'continue', label: s('continue'), description: s('continueHint') },
            ],
          },
          {
            label: s('visibility'),
            value: 'org',
            onChange: noop,
            options: [
              { value: 'org', label: s('org') },
              { value: 'anyone', label: s('anyone'), description: s('anyoneOff'), disabled: true },
            ],
          },
        ]}
        onShare={() => {
          setShared(true);
        }}
        onUpdate={noop}
        onRevoke={() => {
          setShared(false);
        }}
      />
    </>
  );
}

function Filters() {
  const [q, setQ] = useState('');
  const [range, setRange] = useState<DateRange>({ start: null, end: null });
  return (
    <FilterBar
      label={s('audit')}
      filters={[
        { kind: 'search', id: 'q', label: s('search'), value: q, onChange: setQ },
        {
          kind: 'select',
          id: 'action',
          label: s('action'),
          value: 'any',
          options: [{ value: 'any', label: s('anyAction') }],
          onChange: noop,
        },
        { kind: 'dateRange', id: 'period', label: s('period'), value: range, onChange: setRange },
      ]}
      onClear={() => {
        setQ('');
        setRange({ start: null, end: null });
      }}
    />
  );
}

function Comments() {
  const [comment, setComment] = useState('');
  return (
    <CommentThread
      label={s('commentsLabel')}
      comments={[
        {
          id: 'c1',
          authorName: s('robin'),
          avatar: { label: s('robin'), initials: s('robinInitials') },
          at: AT,
          body: s('descriptionText'),
        },
        {
          id: 'c2',
          authorName: s('scribe'),
          avatar: scribe(),
          at: AT,
          badge: { id: 'r', label: s('result'), tone: 'accent' },
          highlight: true,
          body: s('reviewDescription'),
        },
      ]}
      composer={
        <CommentComposer
          label={s('comment')}
          placeholder={s('commentPlaceholder')}
          value={comment}
          onChange={setComment}
          onSubmit={noop}
          files={{ items: [], onAdd: noop, onRemove: noop }}
        />
      }
    />
  );
}

export function CollaborationSection() {
  return (
    <GallerySection name="collaboration" title={t('gallery.collaboration.title')}>
      <Specimen caption={t('gallery.collaboration.kanbanBoard.caption')}>
        <Board />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.taskCard.caption')}>
        <Grid minColumn="sm" gap="4">
          <TaskCard
            itemKey={s('key3')}
            title={s('task3')}
            badges={[{ id: 'p', label: s('urgent'), tone: 'danger' }]}
            meta={taskMeta()}
            assignee={sam()}
          />
          <TaskCard
            itemKey={s('key4')}
            title={s('task4')}
            progress={{ label: s('progress'), value: 0.6 }}
            assignee={scribe()}
          />
        </Grid>
        <TaskCard
          itemKey={s('key2')}
          title={s('task2')}
          layout="row"
          meta={taskMeta()}
          badges={[{ id: 'o', label: s('overdue'), tone: 'danger' }]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.metaLine.caption')}>
        <MetaLine
          separator="none"
          items={[...taskMeta(), { id: 'files', icon: 'attach', label: s('files'), accessibleLabel: s('filesLong') }]}
          size="sm"
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.sectionHeader.caption')}>
        <SectionHeader
          title={s('sectionCount')}
          count={4}
          description={s('sectionDescription')}
          actions={<IconButton icon="plus" label={s('comment')} size="sm" variant="ghost" />}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.descriptionListProperties.caption')}>
        <DescriptionList
          layout="properties"
          label={s('properties')}
          items={[
            {
              id: 'status',
              term: s('status'),
              details: (
                <Select
                  label={s('status')}
                  hideLabel
                  value="doing"
                  options={[
                    { value: 'doing', label: s('doing') },
                    { value: 'done', label: s('done') },
                  ]}
                  onChange={noop}
                />
              ),
            },
            {
              id: 'assignee',
              term: s('assignee'),
              details: <PersonCell name={s('sam')} avatar={{ initials: s('samInitials') }} />,
            },
            { id: 'due', term: s('dueDate'), details: s('due') },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.detailPanel.caption')}>
        <DetailPanel
          eyebrow={s('key')}
          title={s('task3')}
          properties={[{ id: 'due', term: s('dueDate'), details: s('due') }]}
          propertiesLabel={s('properties')}
          sections={[{ id: 'description', title: s('description'), content: s('descriptionText') }]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.agentRunCard.caption')}>
        <RunCard
          title={s('working')}
          agent={scribe()}
          status="running"
          phase={{ label: s('workingStatus'), tone: 'accent' }}
          progress={0.6}
          currentStep={s('drafting')}
          createdAt={AT}
          actions={[{ id: 'cancel', label: s('cancel'), onSelect: noop, variant: 'ghost' }]}
        >
          <ReviewPrompt
            title={s('reviewTitle')}
            description={s('reviewDescription')}
            onApprove={noop}
            onRequestChanges={noop}
          />
        </RunCard>
      </Specimen>
      <Specimen caption={t('gallery.collaboration.reviewPrompt.caption')}>
        <ReviewPrompt title={s('reviewTitle')} onApprove={noop} onRequestChanges={noop} pending="approve" />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.actionBar.caption')}>
        <ActionBar
          label={s('invitations')}
          actions={[
            { id: 'resend', label: s('resend'), icon: 'mail', onSelect: noop },
            { id: 'revoke', label: s('revoke'), variant: 'danger', onSelect: noop },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.commentThread.caption')}>
        <Comments />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.commentItem.caption')}>
        <CommentItem authorName={s('sam')} avatar={{ label: s('sam'), initials: s('samInitials') }} at={AT}>
          {s('descriptionText')}
        </CommentItem>
      </Specimen>
      <Specimen caption={t('gallery.collaboration.commentComposer.caption')}>
        <CommentComposer label={s('comment')} value="" onChange={noop} onSubmit={noop} />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.activityFeed.caption')}>
        <ActivityFeed label={s('activityLabel')} entries={activity()} />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.activityFeedItem.caption')}>
        <ActivityFeedItem actor={scribe()} summary={s('delegatedSentence')} at={AT} icon="agent" />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.memberTable.caption')}>
        <MemberTable
          label={s('members')}
          members={members()}
          roles={{
            options: [
              { value: ROLE.owner, label: s('owner') },
              { value: ROLE.admin, label: s('admin') },
              { value: ROLE.member, label: s('member') },
            ],
            onChange: noop,
            canChange: (member) => member.roleId !== ROLE.owner,
          }}
          rowActions={() => [{ id: 'remove', label: s('remove'), danger: true, onSelect: noop }]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.personCell.caption')}>
        <PersonCell
          name={s('priya')}
          secondary={s('priyaEmail')}
          avatar={{ initials: s('priyaInitials') }}
          presence="busy"
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.permissionMatrix.caption')}>
        <PermissionMatrix
          label={s('roles')}
          roles={[
            {
              id: ROLE.admin,
              name: s('roleAdmin'),
              granted: [PERMISSION.view, PERMISSION.edit, PERMISSION.invite, PERMISSION.manage],
            },
            { id: ROLE.member, name: s('roleMember'), granted: [PERMISSION.view, PERMISSION.edit] },
            { id: ROLE.guest, name: s('roleGuest'), granted: [PERMISSION.view] },
          ]}
          groups={[
            {
              id: 'projects',
              label: s('groupProjects'),
              permissions: [
                { id: PERMISSION.view, label: s('viewProjects') },
                { id: PERMISSION.edit, label: s('editTasks') },
              ],
            },
            {
              id: 'members',
              label: s('groupMembers'),
              permissions: [
                { id: PERMISSION.invite, label: s('inviteMembers') },
                { id: PERMISSION.manage, label: s('manageMembers') },
              ],
            },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.inviteForm.caption')}>
        <InviteForm
          roles={[
            { value: ROLE.member, label: s('member') },
            { value: ROLE.admin, label: s('admin') },
          ]}
          defaultRoleId={ROLE.member}
          onSubmit={noop}
          result={s('invited')}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.inviteList.caption')}>
        <InviteList
          label={s('invitations')}
          invites={[
            {
              id: 'i1',
              title: s('dana'),
              detail: s('inviteDetail'),
              status: { id: 's', label: s('pending'), tone: 'accent' },
              meta: [{ id: 'e', icon: 'clock', label: s('expires') }],
            },
            {
              id: 'i2',
              title: s('lee'),
              detail: s('inviteDetail'),
              status: { id: 's', label: s('expired'), tone: 'warning' },
            },
          ]}
          actions={() => [
            { id: 'resend', label: s('resend'), onSelect: noop },
            { id: 'revoke', label: s('revoke'), variant: 'danger', onSelect: noop },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.auditLogView.caption')}>
        <AuditLogView
          label={s('audit')}
          rows={audit()}
          exportFormats={[
            { id: 'csv', label: s('csv') },
            { id: 'json', label: s('json') },
          ]}
          onExport={noop}
        />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.filterBar.caption')}>
        <Filters />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.shareDialog.caption')}>
        <Share />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.copyField.caption')}>
        <CopyField label={s('link')} value={SHARE_URL} />
      </Specimen>
      <Specimen caption={t('gallery.collaboration.projectCard.caption')}>
        <Grid minColumn="md" gap="4" as="ul">
          <ProjectCard
            as="li"
            to="#"
            name={s('project1')}
            itemKey={s('project1Key')}
            description={s('project1Description')}
            progress={{ label: s('projectProgress'), value: 6, max: 9, valueText: s('projectProgressText') }}
            meta={[{ id: 'due', icon: 'calendar', label: s('due') }]}
            people={{
              label: s('projectPeople'),
              people: [
                { id: 'a', label: s('robin'), initials: s('robinInitials') },
                { id: 'b', label: s('sam'), initials: s('samInitials') },
              ],
            }}
          />
          <ProjectCard
            as="li"
            to="#"
            name={s('project2')}
            itemKey={s('project2Key')}
            badges={[{ id: 'a', label: s('archived') }]}
          />
        </Grid>
      </Specimen>
      {/* @gen:specimens:collaboration */}
    </GallerySection>
  );
}
