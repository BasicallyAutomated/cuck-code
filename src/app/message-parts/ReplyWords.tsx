/**
 * One stretch of a reply's words, where it came in the reply (`replyFlow`): its own render document's markdown,
 * painted a few times a second while it streams (./reply-render.ts) and at once when it is final; its plain
 * text until a render is in.
 */
import { Text } from '@cuckcode/ui';
import { MarkdownBlocks } from '../markdown/index.ts';
import { useServices } from '../services.ts';
import type { ReplyFlowItem } from './reply-flow.ts';
import { useReplyRender } from './reply-render.ts';

export function ReplyWords({ item }: { readonly item: Extract<ReplyFlowItem, { readonly kind: 'text' }> }) {
  const { markdown } = useServices();
  const rendered = useReplyRender(markdown.store, item.key);
  if (rendered !== undefined && rendered.status !== 'pending') return <MarkdownBlocks message={rendered} />;
  const text = item.text.trim();
  return text === '' ? null : <Text as="p">{text}</Text>;
}
