/**
 * ConsentDialog — the consent step (the props' JSDoc in ../../types.ts says when to use it): a Dialog holding the
 * ConsentPanel, a refusal above the buttons, then Cancel (where focus starts) and Allow (busy while pending).
 */
import { useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ConsentDialogProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Dialog } from '../../Dialog/Dialog.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { ConsentPanel } from '../ConsentPanel/ConsentPanel.tsx';

export function ConsentDialog({
  open,
  onClose,
  onAllow,
  subject,
  groups,
  notes,
  title,
  allowLabel,
  pending = false,
  error,
  children,
}: ConsentDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
      title={title ?? t('ui.consentDialog.title', { name: subject.name })}
      hideTitle
      size="md"
      initialFocus={cancel}
      footer={
        <Stack gap="3">
          {error === undefined ? null : (
            <Callout tone="danger" icon="error">
              {error}
            </Callout>
          )}
          <Inline gap="2" justify="end" wrap>
            <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
              {t('ui.consentDialog.cancel')}
            </Button>
            <Button variant="primary" icon="permission" loading={pending} onClick={onAllow}>
              {allowLabel ?? t('ui.consentDialog.allow')}
            </Button>
          </Inline>
        </Stack>
      }
    >
      <ConsentPanel subject={subject} groups={groups} {...(notes === undefined ? {} : { notes })}>
        {children}
      </ConsentPanel>
    </Dialog>
  );
}
