/**
 * AddMembersDialog — a modal Dialog with two ways to add people (AddMembersDialogProps): the organisation's people
 * (MemberPicker) or, when `invite` is given, invitations by email (InviteForm), switched by a SegmentedControl.
 */
import { useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { AddMembersDialogProps, AddMembersMode } from '../../types.ts';
import { Dialog } from '../../Dialog/Dialog.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { InviteForm } from '../InviteForm/InviteForm.tsx';
import { MemberPicker } from '../MemberPicker/MemberPicker.tsx';
import styles from './AddMembersDialog.module.css';

export function AddMembersDialog({
  open,
  onOpenChange,
  title,
  description,
  people,
  invite,
  defaultMode = 'people',
}: AddMembersDialogProps) {
  const [mode, setMode] = useState<AddMembersMode>(invite === undefined ? 'people' : defaultMode);
  const search = useRef<HTMLInputElement>(null);
  const shown: AddMembersMode = invite === undefined ? 'people' : mode;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      {...(description === undefined ? {} : { description })}
      size="md"
      {...(shown === 'people' ? { initialFocus: search } : {})}
    >
      <div className={styles['add-members-dialog']} data-ui="add-members-dialog">
        {invite === undefined ? null : (
          <SegmentedControl
            label={t('ui.work.addMembers.mode')}
            value={shown}
            options={[
              { value: 'people', label: t('ui.work.addMembers.people'), icon: 'routePeople' },
              { value: 'email', label: t('ui.work.addMembers.email'), icon: 'mail' },
            ]}
            onChange={setMode}
          />
        )}
        {shown === 'people' || invite === undefined ? (
          <MemberPicker {...people} ref={search} />
        ) : (
          <InviteForm {...invite} />
        )}
      </div>
    </Dialog>
  );
}
