/**
 * One tool the agent called, as a card from the moment the model decided on it: running (with its time ticking) until
 * its result comes, then done or failed, its arguments and result behind the toggle (2026-11-25: a read, a search or a
 * write ran with nothing on screen). A command has its own live card instead (`TOOLS_WITH_OWN_CARD`).
 *
 * In a long session's history the arguments or the result may be a preview (`clipped`): opened, the card reads its
 * reply whole (`getCodeSessionMessage`, once per reply) and shows them in full. Whether it is open is kept with the
 * row (src/app/message-parts/thinking.ts, `usePersistedOpen`), so a card scrolled away and back stays as it was.
 */
import { useQuery } from '@tanstack/react-query';
import { ErrorState, Skeleton } from '@cuckcode/ui';
import { ToolCallCard } from '@cuckcode/chat-ui';
import { useServices } from '../services.ts';
import { useElapsed } from './elapsed.ts';
import { usePersistedOpen } from './thinking.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import type { ReplyItem } from './reply-flow.ts';
import { isClipped, wholeMessageQuery, wholeToolOf, type WholeSource } from './whole-message.ts';

export function ToolRun({
  item,
  streaming,
  rowKey,
  whole = null,
}: {
  readonly item: Extract<ReplyItem, { readonly kind: 'tool' }>;
  /** The reply still streams: a call without its result is running (else it never answered). */
  readonly streaming: boolean;
  /** The row the card is in (its open state is kept there). */
  readonly rowKey: string;
  /** Where the reply is read whole when a part is a preview; null: it never is (a reply streamed here). */
  readonly whole?: WholeSource | null;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [open, setOpen] = usePersistedOpen(rowKey, `tool:${item.call.id}`);
  const clipped = isClipped(item.call) || isClipped(item.result);
  const read = useQuery({
    ...wholeMessageQuery(api, whole ?? { sessionId: '', messageId: '' }),
    enabled: open && clipped && whole !== null,
  });
  const full = read.data === undefined ? null : wholeToolOf(read.data, item.call.id);
  const call = full?.call ?? item.call;
  const result = full === null ? item.result : full.result;
  const status = result === null ? (streaming ? 'running' : 'error') : result.isError ? 'error' : 'done';
  const elapsed = useElapsed(status === 'running' ? call.id : null);
  // A preview whose whole form is on its way (or could not be read) says so where the result goes.
  const waiting = clipped && whole !== null && full === null;
  return (
    <ToolCallCard
      name={call.name}
      status={status}
      input={call.input}
      {...(elapsed === null ? {} : { durationMs: elapsed })}
      {...(result === null || waiting ? {} : { output: result.output })}
      open={open}
      onOpenChange={setOpen}
    >
      {waiting ? (
        read.isError ? (
          <ErrorState
            compact
            title={t('code.agent.toolGroup.wholeFailed')}
            error={toApiErrorBody(read.error)}
            onRetry={() => void read.refetch()}
          />
        ) : (
          <Skeleton lines={2} />
        )
      ) : undefined}
    </ToolCallCard>
  );
}
