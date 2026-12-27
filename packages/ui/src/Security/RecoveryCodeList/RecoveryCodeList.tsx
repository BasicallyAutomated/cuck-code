/**
 * RecoveryCodeList — the note (each code works once, shown only now), the RecoveryCodeGrid, then an ActionBar: Copy
 * all (the library's copy behaviour: one code per line, announced), Download and New codes when the caller offers
 * them.
 */
import { t } from '../../adapters/strings.ts';
import type { ActionSpec, RecoveryCodeListProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';
import { useCopyFeedback } from '../../lib/use-copy-feedback.ts';
import { RecoveryCodeGrid } from '../RecoveryCodeGrid/RecoveryCodeGrid.tsx';

export function RecoveryCodeList({
  label,
  codes,
  used,
  onDownload,
  onRegenerate,
  regenerating = false,
  description,
}: RecoveryCodeListProps) {
  const { state, copy } = useCopyFeedback({ copied: t('ui.recoveryCodes.copied') });
  const actions: ActionSpec[] = [
    {
      id: 'copy',
      label:
        state === 'copied'
          ? t('ui.copy.copied')
          : state === 'failed'
            ? t('ui.copy.failedShort')
            : t('ui.recoveryCodes.copyAll'),
      icon: state === 'copied' ? 'check' : 'copy',
      onSelect: () => {
        copy(codes.join('\n'));
      },
    },
    ...(onDownload === undefined
      ? []
      : [{ id: 'download', label: t('ui.recoveryCodes.download'), icon: 'download' as const, onSelect: onDownload }]),
    ...(onRegenerate === undefined
      ? []
      : [
          {
            id: 'regenerate',
            label: t('ui.recoveryCodes.regenerate'),
            icon: 'regenerate' as const,
            variant: 'ghost' as const,
            loading: regenerating,
            onSelect: onRegenerate,
          },
        ]),
  ];
  return (
    <Stack gap="3">
      <Text as="p" size="sm" tone="muted">
        {description ?? t('ui.recoveryCodes.description')}
      </Text>
      <RecoveryCodeGrid label={label} codes={codes} {...(used === undefined ? {} : { used })} />
      <ActionBar label={t('ui.recoveryCodes.actions')} actions={actions} />
    </Stack>
  );
}
