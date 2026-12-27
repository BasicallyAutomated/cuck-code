/**
 * SecretDialog — hands over a just-created secret (the props' JSDoc in ../../types.ts says when to use it): a Dialog
 * around a SecretReveal, closed by its one button, Escape or the close button.
 */
import { t } from '../../adapters/strings.ts';
import type { SecretDialogProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Dialog } from '../../Dialog/Dialog.tsx';
import { SecretReveal } from '../SecretReveal/SecretReveal.tsx';

export function SecretDialog({ open, onClose, title, description, secrets, children, doneLabel }: SecretDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      {...(description === undefined ? {} : { description })}
      size="md"
      footer={
        <Button variant="primary" onClick={onClose}>
          {doneLabel ?? t('ui.secretDialog.done')}
        </Button>
      }
    >
      <SecretReveal secrets={secrets}>{children}</SecretReveal>
    </Dialog>
  );
}
