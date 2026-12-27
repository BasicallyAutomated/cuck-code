/**
 * Session settings › Claude Code conversation (2026-12-12, Coursework Main: every "continue" started a fresh
 * conversation from a summary while the real one, mid-plan, was intact): the Claude Code conversations this chat has run in, newest first, which one its next reply
 * continues, and Continue this conversation for another, so the next reply resumes it at its end, whole. Only for a
 * chat that ran in more than one (`listCodeSessionClaudeConversations`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSessionClaudeConversation } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, formatDateTime, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Button, Inline, RadioGroup, Stack, Text, useToast } from '@cuckcode/ui';

const keyOf = (sessionId: string) => ['code', 'session-claude-conversations', sessionId] as const;

export function ClaudeConversations({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const listed = useQuery({
    queryKey: keyOf(sessionId),
    queryFn: ({ signal }) => api.listCodeSessionClaudeConversations(sessionId, { signal }),
    retry: false,
  });
  const conversations = listed.data?.conversations ?? [];
  const current = conversations.find((each) => each.current)?.engineSessionId ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = picked ?? current ?? conversations[0]?.engineSessionId ?? '';
  const go = useMutation({
    mutationFn: (engineSessionId: string) => api.continueCodeSessionClaudeConversation(sessionId, { engineSessionId }),
    onSuccess: (updated) => {
      client.setQueryData(keyOf(sessionId), updated);
      setPicked(null);
      toast.show({ title: t('code.agent.limits.conversations.continued'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.limits.conversations.failed'),
        description: toApiErrorBody(error).message as CopyText,
        tone: 'danger',
      });
    },
  });
  if (conversations.length < 2) return null;
  const label = (each: CodeSessionClaudeConversation) =>
    t('code.agent.limits.conversations.option', {
      when: formatDateTime(each.lastAt),
      turns: formatCount(each.turns),
    });
  const description = (each: CodeSessionClaudeConversation) =>
    each.current
      ? t('code.agent.limits.conversations.current')
      : each.available
        ? t('code.agent.limits.conversations.earlier')
        : t('code.agent.limits.conversations.missing');
  return (
    <Stack gap="2">
      <RadioGroup<string>
        id="session-settings-claude-conversation"
        label={t('code.agent.limits.conversations.title')}
        description={t('code.agent.limits.conversations.description')}
        value={chosen}
        onChange={setPicked}
        options={conversations.map((each) => ({
          value: each.engineSessionId,
          label: label(each),
          description: description(each),
          ...(each.available ? {} : { disabled: true }),
        }))}
      />
      <Inline gap="2" align="center">
        <Button
          variant="secondary"
          size="sm"
          disabled={chosen === current || chosen === '' || go.isPending}
          onClick={() => {
            go.mutate(chosen);
          }}
        >
          {t('code.agent.limits.conversations.continue')}
        </Button>
        {chosen === current ? <Text tone="muted">{t('code.agent.limits.conversations.already')}</Text> : null}
      </Inline>
    </Stack>
  );
}
