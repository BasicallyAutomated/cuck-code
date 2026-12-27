/**
 * CopyButton — an icon button that copies `value` (the library's copy behaviour: ../lib/use-copy-feedback.ts). For a
 * moment it shows a tick and is named "Copied" (or "Couldn’t copy"), and announces that once.
 */
import { t } from '../adapters/strings.ts';
import type { CopyButtonProps } from '../types.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { useCopyFeedback } from '../lib/use-copy-feedback.ts';

export function CopyButton({ value, label, size = 'sm' }: CopyButtonProps) {
  const { state, copy } = useCopyFeedback();
  return (
    <IconButton
      icon={state === 'copied' ? 'check' : 'copy'}
      label={state === 'copied' ? t('ui.copy.copied') : state === 'failed' ? t('ui.copy.failedShort') : label}
      size={size}
      onClick={() => {
        copy(value);
      }}
    />
  );
}
