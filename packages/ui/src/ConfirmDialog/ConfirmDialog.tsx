/**
 * ConfirmDialog — an alert dialog asking to confirm one action: a Modal (ModalView) with the confirmation's dismiss
 * policy (CONFIRM_DISMISS: role `alertdialog`, no backdrop, no Close button, Escape cancels). Initial
 * focus goes to the safe action (Cancel), which comes first in reading order, so neither Enter nor a reflexive
 * Tab-then-Enter confirms. The confirm button is `danger` for destructive actions. An `onConfirm` that returns a
 * promise keeps the dialog open, with the button loading, until it settles.
 */
import { useRef, useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { ConfirmDialogProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { ModalView } from '../Modal/ModalView.tsx';
import { CONFIRM_DISMISS } from '../Overlay/dismiss.ts';

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  onConfirm,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);

  const confirm = (): void => {
    const result = onConfirm();
    if (result === undefined) {
      onOpenChange(false);
      return;
    }
    setBusy(true);
    result.then(
      () => {
        setBusy(false);
        onOpenChange(false);
      },
      () => {
        // The caller reports the failure (in place or in a toast); the question stays, so they can retry.
        setBusy(false);
      },
    );
  };

  return (
    <ModalView
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      {...(description === undefined ? {} : { description })}
      dismiss={CONFIRM_DISMISS}
      size="sm"
      initialFocus={cancelRef}
      data-ui="confirm-dialog"
      footer={
        <>
          <Button
            ref={cancelRef}
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {cancelLabel ?? t('ui.confirm.cancel')}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} loading={busy} onClick={confirm}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
