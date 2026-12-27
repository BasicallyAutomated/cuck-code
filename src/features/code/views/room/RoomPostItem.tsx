/**
 * One post in the room: who wrote it and what kind it is on one line, its text, and for a structured post its
 * resource, who it is for and until when, with one status chip for a claim's state.
 */
import { Badge, Inline, Stack, Text } from '@cuckcode/ui';
import type { RoomPost } from '../../../../api/contract/index.ts';
import { formatDate } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { authorText, kindText, resourceText, untilText } from './words.ts';

const STATE_TONE = { active: 'accent', released: 'neutral', expired: 'neutral' } as const;

export function RoomPostItem({ post }: { readonly post: RoomPost }) {
  const t = useCopy();
  const until = untilText(post);
  return (
    <Stack as="li" gap="1">
      <Inline gap="2" align="center" wrap>
        <Text size="sm" weight="semibold">
          {t('room.post.item', { author: authorText(post), kind: kindText(post.kind) })}
        </Text>
        {post.state === null ? null : <Badge tone={STATE_TONE[post.state]}>{t(`room.state.${post.state}`)}</Badge>}
        <Text size="sm" tone="subtle">
          {t('room.post.at', { time: formatDate(post.at) })}
        </Text>
      </Inline>
      {post.text === '' ? null : <Text>{post.text}</Text>}
      {post.resource === null && post.forAgent === null && until === null ? null : (
        <Inline gap="3" wrap>
          {post.resource === null ? null : (
            <Text size="sm" tone="muted">
              {resourceText(post.resource)}
            </Text>
          )}
          {post.forAgent === null ? null : (
            <Text size="sm" tone="muted">
              {t('room.post.forAgent', { name: post.forAgent })}
            </Text>
          )}
          {until === null || post.state !== 'active' ? null : (
            <Text size="sm" tone="muted">
              {until}
            </Text>
          )}
        </Inline>
      )}
    </Stack>
  );
}
