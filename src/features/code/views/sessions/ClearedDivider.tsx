/**
 * The "cleared, view earlier" divider (`/clear`, design notes 2026-12-02 § C): the messages from before the clear
 * are kept, not deleted, and fold away behind it; "View earlier" shows them again in place. The model is sent none of
 * them (server/features/sessions/clear.ts). A transcript draws it at `clearedSplit` (./use-session-lifecycle.ts) with
 * the earlier messages as its children (./cleared-rows.tsx); the phone's timeline, whose entries are its own, holds the
 * earlier ones itself and follows `open`.
 */
import type { ReactNode } from 'react';
import { Disclosure, Divider, Stack, Text } from '@cuckcode/ui';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export function ClearedDivider({
  count,
  children = null,
  open,
  onOpenChange,
}: {
  /** How many messages came before the clear. */
  readonly count: number;
  /** Those messages, drawn only once the person opens them (none: the host shows them, following `open`). */
  readonly children?: ReactNode;
  /** Controlled: whether the earlier messages show (with `onOpenChange`). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const t = useCopy();
  return (
    <Stack gap="1">
      <Disclosure
        showLabel={t(`code.agent.lifecycle.viewEarlier.${pluralForm(count)}`, { count: formatCount(count) })}
        hideLabel={t('code.agent.lifecycle.hideEarlier')}
        lazy
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
      >
        {children}
      </Disclosure>
      <Divider />
      <Text size="sm" tone="muted" align="center">
        {t('code.agent.lifecycle.cleared')}
      </Text>
    </Stack>
  );
}
