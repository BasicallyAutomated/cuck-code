/**
 * The collapsible reasoning block of a reply: "Thinking… 0:12" with its newest line while it streams (growing as the
 * reasoning arrives), then "Thought for N seconds"; open, the whole reasoning.
 */
import { Stack, Text } from '@cuckcode/ui';
import { ThinkingBlock } from '@cuckcode/chat-ui';
import type { RowKey } from '../markdown/index.ts';
import { useElapsed } from './elapsed.ts';
import { partStatus, usePersistedOpen, type ThinkingPart } from './thinking.ts';

/** Paragraphs of plain text (split at blank lines), each with where it starts (its key while the text grows). */
function paragraphsOf(text: string): { readonly at: number; readonly text: string }[] {
  const paragraphs: { at: number; text: string }[] = [];
  let start = 0;
  while (start < text.length) {
    const blank = text.indexOf('\n\n', start);
    const end = blank < 0 ? text.length : blank;
    const paragraph = text.slice(start, end).trim();
    if (paragraph !== '') paragraphs.push({ at: start, text: paragraph });
    start = end + 2;
  }
  return paragraphs;
}

export interface ReplyThinkingProps {
  readonly rowKey: RowKey;
  /** Where in the row its open state is kept (default `parts:thinking`): a reply with several blocks names each. */
  readonly slot?: string;
  readonly part: ThinkingPart;
  readonly streaming: boolean;
  readonly stopped: boolean;
  /** Told when the person opens or closes it (a Code tab reply reads its whole reasoning when opened). */
  readonly onOpenChange?: (open: boolean) => void;
}

/** The reasoning above a reply: "Thinking…" with its newest line while it streams, then "Thought for N seconds". */
export function ReplyThinking({
  rowKey,
  slot = 'parts:thinking',
  part,
  streaming,
  stopped,
  onOpenChange,
}: ReplyThinkingProps) {
  const [open, setOpen] = usePersistedOpen(rowKey, slot);
  const paragraphs = paragraphsOf(part.text);
  const lines = part.text.split('\n').filter((line) => line.trim() !== '');
  const status = partStatus(part.durationMs !== undefined, streaming, stopped);
  // While it thinks, how long so far (from when this page saw it start): a long think reads as working.
  const elapsed = useElapsed(status === 'streaming' ? 'thinking' : null);
  return (
    <ThinkingBlock
      status={status}
      {...(part.durationMs === undefined ? {} : { durationMs: part.durationMs })}
      {...(status === 'streaming' ? { latestLine: lines.at(-1) ?? '' } : {})}
      {...(elapsed === null ? {} : { elapsedMs: elapsed })}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
    >
      <Stack gap="2">
        {paragraphs.map((paragraph) => (
          <Text key={paragraph.at} as="p" size="sm" tone="muted">
            {paragraph.text}
          </Text>
        ))}
      </Stack>
    </ThinkingBlock>
  );
}
