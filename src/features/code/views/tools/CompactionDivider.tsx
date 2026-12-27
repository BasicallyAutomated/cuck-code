/**
 * The divider a compaction leaves in the transcript, drawn from the session's history (`compaction` message part).
 * This app's own says the history a turn sends, before → after; Claude Code's (`engine: 'claude-code'`) says so and
 * gives the numbers Claude Code reported (only the size before, when it gave no size after).
 */
import { Divider, Stack, Text } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import type { CompactionPart } from '../../state/agent.ts';
import { tokens } from './use-session-actions.tsx';

export function CompactionDivider({ part }: { readonly part: CompactionPart }) {
  const t = useCopy();
  const before = part.tokensBefore === null ? null : tokens(part.tokensBefore);
  const after = part.tokensAfter === null ? null : tokens(part.tokensAfter);
  const base =
    part.engine === 'claude-code'
      ? before === null
        ? t('code.agent.options.compactDividerClaudeCodePlain')
        : after === null
          ? t('code.agent.options.compactDividerClaudeCodeBefore', { before })
          : t('code.agent.options.compactDividerClaudeCode', { before, after })
      : before === null || after === null
        ? t('code.agent.options.compactDividerPlain')
        : t('code.agent.options.compactDivider', { before, after });
  const focus = part.focus === null ? '' : ` · ${t('code.agent.options.compactDividerFocus', { focus: part.focus })}`;
  return (
    <Stack gap="1">
      <Divider />
      <Text size="sm" tone="muted" align="center">
        {`${base}${focus}`}
      </Text>
    </Stack>
  );
}
