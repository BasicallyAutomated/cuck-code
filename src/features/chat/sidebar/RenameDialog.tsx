/** The rename dialog of the conversation actions (./conversation-actions.tsx): the title in a field; Enter saves. */
import type { CopyText } from '../../../copy/index.ts';
import { Button, Dialog, Form, TextField } from '@cuckcode/ui';

/** The conversation being renamed and the title typed so far. */
export interface Renaming {
  readonly id: string;
  readonly title: string;
  /** A chat on sessions (../sessions/chats.ts): the session is renamed. */
  readonly onSession?: boolean;
}

export interface RenameDialogProps {
  readonly renaming: Renaming | null;
  readonly saving: boolean;
  readonly onChange: (title: string) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  readonly labels: {
    readonly title: CopyText;
    readonly field: CopyText;
    readonly save: CopyText;
    readonly cancel: CopyText;
  };
}

export function RenameDialog({ renaming, saving, onChange, onCancel, onSave, labels }: RenameDialogProps) {
  const blank = (renaming?.title.trim() ?? '') === '';
  return (
    <Dialog
      open={renaming !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={labels.title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            {labels.cancel}
          </Button>
          <Button variant="primary" onClick={onSave} disabled={blank} loading={saving}>
            {labels.save}
          </Button>
        </>
      }
    >
      {/* Enter in the field saves (the form's implicit submission). */}
      <Form onSubmit={onSave}>
        <TextField label={labels.field} value={renaming?.title ?? ''} onChange={onChange} />
      </Form>
    </Dialog>
  );
}
