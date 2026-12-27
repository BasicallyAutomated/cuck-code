/**
 * The session's modes in the Code tab (A2.4, § Permission modes): all five are offered — Plan, Manual (ask), Auto-edit,
 * Auto (the reviewer decides each action) and Bypass — because only the server knows the person's ceiling. A pick
 * above it is REFUSED there, never silently lowered, and the notice below says so; the session stays in its mode.
 */
import type { PermissionMode } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Callout } from '@cuckcode/ui';

/** Shown after a refused switch until the next one. */
export function ModeRefusedNotice({ refused }: { readonly refused: PermissionMode | null }) {
  const t = useCopy();
  if (refused === null) return null;
  return (
    <Callout tone="warning" icon="warning">
      {t(refused === 'bypass' || refused === 'auto' ? 'code.agent.modeRefusedGuarded' : 'code.agent.modeRefused')}
    </Callout>
  );
}
