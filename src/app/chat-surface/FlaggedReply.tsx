/**
 * A reply the backend's output-safety check flagged (`Message.safety`, capability `moderation.outputSafety`), held on
 * the one chat's row (./ChatMessage.tsx) by the library's SafetyGate: `warn` shows it under a warning, `blur` hides it
 * behind "Show anyway", `withhold` shows the withheld notice instead (the server sends no content then). Whether a
 * blurred reply was shown is kept in the row UI store (the row's open states), so it stays shown when the transcript
 * mounts the row again. Where the surface reports replies (`onReport`: its More menu's Report, `moderation.report`),
 * the notice carries Report too (the warning, the cover and the withheld notice alike).
 */
import { useMemo, type ReactNode } from 'react';
import type { MessageSafety } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { SafetyGate, type ActionSpec } from '@cuckcode/ui';
import { usePersistedOpen } from '../message-parts/thinking.ts';
import { reasonWords } from '../moderation/words.ts';

export function FlaggedReply({
  safety,
  rowKey,
  onReport,
  children,
}: {
  readonly safety: MessageSafety;
  /** The transcript row (where "shown anyway" is kept). */
  readonly rowKey: string;
  /** Opens the report of this reply; absent: the notice has no Report. */
  readonly onReport?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const t = useCopy();
  const [revealed, setRevealed] = usePersistedOpen(rowKey, 'safety:revealed');
  const actions = useMemo<readonly ActionSpec[] | undefined>(
    () =>
      onReport === undefined
        ? undefined
        : [{ id: 'report', label: t('moderation.report.action'), icon: 'report', onSelect: onReport }],
    [onReport, t],
  );
  return (
    <SafetyGate
      action={safety.action}
      level={safety.level}
      categories={safety.categories.map(reasonWords)}
      revealed={revealed}
      onRevealedChange={setRevealed}
      {...(actions === undefined ? {} : { actions })}
    >
      {children}
    </SafetyGate>
  );
}
