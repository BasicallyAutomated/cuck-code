/**
 * The "Access" gallery section (packages/ui/src/Work): editing who may do what and who belongs — a permission's label with
 * its description and needs, the permission matrix editing one role (keyboard grid: arrows move, Space toggles; a
 * locked cell), the member picker and the add-members dialog (people of the organisation, or invitations by email),
 * an invitation card and the invitation landing in its states. Every word is the section's copy
 * (`gallery.access.sample`). Specimens go above the anchor; pnpm component:remove deletes the section again with its
 * last specimen.
 */
import { useState } from 'react';
import type { gallery } from '../../../copy/en/gallery.ts';
import { t } from '../../../copy/index.ts';
import {
  AddMembersDialog,
  Button,
  InviteCard,
  InviteStatusScreen,
  MemberPicker,
  PermissionLabel,
  PermissionMatrix,
  type InviteCardProps,
  type MemberPickerPerson,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

type SampleKey = keyof typeof gallery.access.sample;
/** The section's sample words (one copy block the specimens share). */
const s = (key: SampleKey) => t(`gallery.access.sample.${key}`);

const noop = (): void => undefined;

/** Machine values of the specimens (ids, a timestamp). */
const EXPIRES = '2026-10-07T09:00:00.000Z';
const PERMISSION = { view: 'projects.view', edit: 'projects.manage', invite: 'members.invite', see: 'members.view' };
const ROLE = { reviewer: 'reviewer', member: 'member' } as const;

const people = (): MemberPickerPerson[] => [
  { id: 'p1', name: s('mateo'), detail: s('mateoEmail') },
  { id: 'p2', name: s('alex'), detail: s('alexEmail') },
];

const roleOptions = () => [
  { value: ROLE.member, label: s('member') },
  { value: 'viewer', label: s('viewer') },
];

const invite = (): InviteCardProps => ({
  orgName: s('org'),
  inviterName: s('inviter'),
  roleName: s('guest'),
  projectName: s('project'),
  expiresAt: EXPIRES,
});

function EditableMatrix() {
  const [granted, setGranted] = useState<readonly string[]>([PERMISSION.view, PERMISSION.see]);
  return (
    <PermissionMatrix
      label={s('matrix')}
      roles={[{ id: ROLE.reviewer, name: s('reviewer'), granted }]}
      isEditable={() => true}
      isLocked={(_role, permission) => permission === PERMISSION.see}
      onToggle={(_role, permission, on) => {
        setGranted((current) => (on ? [...current, permission] : current.filter((each) => each !== permission)));
      }}
      groups={[
        {
          id: 'projects',
          label: s('groupProjects'),
          permissions: [
            { id: PERMISSION.view, label: s('viewProjects'), description: s('viewProjectsHint') },
            {
              id: PERMISSION.edit,
              label: s('editProjects'),
              description: s('editProjectsHint'),
              requires: [PERMISSION.view],
            },
          ],
        },
        {
          id: 'members',
          label: s('groupMembers'),
          permissions: [
            { id: PERMISSION.see, label: s('viewMembers') },
            { id: PERMISSION.invite, label: s('inviteMembers'), requires: [PERMISSION.see] },
          ],
        },
      ]}
    />
  );
}

function DialogSpecimen() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        icon="plus"
        onClick={() => {
          setOpen(true);
        }}
      >
        {s('addMembers')}
      </Button>
      {open ? (
        <AddMembersDialog
          open
          onOpenChange={setOpen}
          title={s('addTitle')}
          people={{
            label: s('peopleLabel'),
            people: people(),
            onQueryChange: noop,
            roles: roleOptions(),
            defaultRoleId: ROLE.member,
            onSubmit: noop,
          }}
          invite={{ roles: roleOptions(), defaultRoleId: ROLE.member, onSubmit: noop }}
        />
      ) : null}
    </>
  );
}

export function AccessSection() {
  return (
    <GallerySection name="access" title={t('gallery.access.title')}>
      <Specimen caption={t('gallery.access.permissionLabel.caption')}>
        <PermissionLabel label={s('editProjects')} description={s('editProjectsHint')} needs={[s('viewProjects')]} />
      </Specimen>
      <Specimen caption={t('gallery.access.permissionMatrix.caption')}>
        <EditableMatrix />
      </Specimen>
      <Specimen caption={t('gallery.access.memberPicker.caption')}>
        <MemberPicker
          label={s('peopleLabel')}
          people={people()}
          onQueryChange={noop}
          roles={roleOptions()}
          defaultRoleId={ROLE.member}
          onSubmit={noop}
        />
      </Specimen>
      <Specimen caption={t('gallery.access.addMembersDialog.caption')}>
        <DialogSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.access.inviteCard.caption')}>
        <InviteCard
          {...invite()}
          headingLevel={3}
          email={s('email')}
          status={{ id: 'status', label: s('pending'), tone: 'accent' }}
          actions={[
            { id: 'accept', label: s('accept'), variant: 'primary', onSelect: noop },
            { id: 'decline', label: s('decline'), onSelect: noop },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.access.inviteStatusScreen.caption')}>
        <InviteStatusScreen
          presentation="inline"
          status="wrongAccount"
          orgName={s('org')}
          invite={{ ...invite(), email: s('email') }}
          notice={{ body: s('wrongAccount') }}
          actions={[
            { id: 'switch', label: s('switch'), variant: 'primary', icon: 'signOut', onSelect: noop },
            { id: 'later', label: s('later'), onSelect: noop },
          ]}
        />
      </Specimen>
      <Specimen caption={t('gallery.access.inviteExpired.caption')}>
        <InviteStatusScreen
          presentation="inline"
          status="expired"
          orgName={s('org')}
          invite={{ ...invite(), expired: true }}
          actions={[{ id: 'home', label: s('continue'), onSelect: noop }]}
        />
      </Specimen>
      {/* @gen:specimens:access */}
    </GallerySection>
  );
}
