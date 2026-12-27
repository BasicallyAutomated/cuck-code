/**
 * Under a turn whose picked model could not answer (`model_unavailable`): each AI account held right now because its
 * vendor refused it for billing (out of credit), until when, and a Resume account button (2026-12-03, and the chat kept refusing for up to an hour).
 *
 * Resume account asks the engine to lift the hold (`checkAiAccountKey`, Settings' "Check now", lifts a billing hold on
 * the person's word) and runs the turn again (`onResumed`): the vendor's answer decides, and a fresh refusal holds the
 * account again and is said here again. A Retry alone also tries a held account once (the engine's
 * server/features/accounts/billing.ts › `personsWord`); this names the account and says why.
 *
 * It adds to the turn's error, which is already on screen with its Retry: while the list loads, if it fails, or with
 * no billing hold, it shows nothing rather than a second loading or error state in the same card.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Inline, Stack, Text, useToast } from '@cuckcode/ui';
import type { AiAccount, AiAccountKeyCheck, Id } from '../../api/contract/index.ts';
import { billingHolds } from './held-accounts.ts';
import { AI_ACCOUNTS_KEY, aiAccountsQuery } from './queries.ts';
import { useServices } from '../services.ts';
import { LOCALE, useCopy } from '../../copy/index.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });

export function HeldAccountNote({ onResumed }: { readonly onResumed: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery({ ...aiAccountsQuery(api), retry: false });
  const failed = (label: string) => {
    toast.show({ title: t('code.agent.heldAccount.resumeFailed', { label }), tone: 'danger' });
  };
  const resume = useMutation({
    mutationFn: (account: AiAccount): Promise<AiAccountKeyCheck> => api.checkAiAccountKey(account.id),
    onSuccess: async (result, account) => {
      await client.invalidateQueries({ queryKey: AI_ACCOUNTS_KEY });
      void client.invalidateQueries({ queryKey: ['ai-billed-to'] });
      if (result.cleared || result.account.status.kind === 'active') onResumed();
      else failed(account.label);
    },
    onError: (_error, account) => {
      failed(account.label);
    },
  });
  // As of the list's reading (the engine answers only holds that are on then); an ended one resumes as active.
  const held = billingHolds(query.data?.accounts ?? [], query.dataUpdatedAt);
  if (held.length === 0) return null;
  const busy = (id: Id): boolean => resume.isPending && resume.variables.id === id;
  return (
    <Stack gap="2" align="start" role="list" aria-label={t('code.agent.heldAccount.title')}>
      {held.map(({ account, until }) => (
        <Stack key={account.id} role="listitem" gap="1" align="start">
          <Inline wrap gap="2" align="center">
            <Text size="sm" weight="medium">
              {t('code.agent.heldAccount.line', {
                label: account.label,
                time: timeFormat.format(new Date(until)),
              })}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              icon="play"
              loading={busy(account.id)}
              disabled={resume.isPending}
              onClick={() => {
                resume.mutate(account);
              }}
            >
              {t('code.agent.heldAccount.resume')}
            </Button>
          </Inline>
          <Text size="sm" tone="muted">
            {t('code.agent.heldAccount.hint')}
          </Text>
        </Stack>
      ))}
    </Stack>
  );
}
