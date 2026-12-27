/**
 * Convert harness (2026-11-29): one dialog for every harness of the server's
 * list (./harnesses.ts). It names the harness the chat runs on now, offers the others (one that cannot answer here is
 * shown with the server's reason and cannot be picked), says what comes along into the picked one, and holds the
 * "Carry the conversation" switch. Converting calls the same runs-on endpoint the Harness menu does; while a reply
 * runs the pick waits for that reply to end, and the dialog says so.
 *
 * A chat with no agent session yet (the Chat tab's, before its first reply: `sessionId` and `runsOn` null) converts
 * through its `unstarted` pick (./harnesses.ts › `UnstartedHarness`); it has said nothing to carry, so the dialog
 * holds no carry switch for it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Box,
  Button,
  Callout,
  Dialog,
  Inline,
  RadioGroup,
  Stack,
  StateView,
  Switch,
  Text,
  useToast,
} from '@cuckcode/ui';
import type { ChatHarnessId, CodeSessionRunsOn } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody, toAsyncState } from '../../shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  CHAT_HARNESSES_KEY,
  carriesOf,
  chatHarnessesQuery,
  chatHarnessOf,
  convertTargets,
  firstAvailable,
  runsOnRequestFor,
  type ConvertTarget,
  type UnstartedHarness,
} from './harnesses.ts';

export function ConvertHarnessDialog({
  sessionId,
  runsOn,
  running,
  open,
  onOpenChange,
  unstarted,
}: {
  /** null with `runsOn` null: the chat has no agent session yet (`unstarted` converts it). */
  readonly sessionId: string | null;
  readonly runsOn: CodeSessionRunsOn | null;
  readonly running: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly unstarted?: UnstartedHarness;
}) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({ ...chatHarnessesQuery(api), enabled: open });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('code.agent.convert.title')}
      description={t('code.agent.convert.description')}
      size="md"
    >
      <StateView
        state={toAsyncState(query, () => void query.refetch())}
        label={t('code.agent.convert.region')}
        errorTitle={t('code.agent.convert.error')}
        isEmpty={(data) => data.harnesses.length === 0}
        empty={{ icon: 'routeCode', title: t('code.agent.convert.empty') }}
      >
        {(data) => (
          <ConvertForm
            sessionId={sessionId}
            runsOn={runsOn}
            running={running}
            targets={convertTargets(
              data.harnesses,
              runsOn === null ? (unstarted?.harness ?? 'cuck-code') : chatHarnessOf(runsOn),
              runsOn === null || (runsOn.peer === null && runsOn.machine === null),
            )}
            onDone={() => {
              onOpenChange(false);
            }}
            {...(unstarted === undefined ? {} : { unstarted })}
          />
        )}
      </StateView>
    </Dialog>
  );
}

function ConvertForm({
  sessionId,
  runsOn,
  running,
  targets,
  onDone,
  unstarted,
}: {
  readonly sessionId: string | null;
  readonly runsOn: CodeSessionRunsOn | null;
  readonly running: boolean;
  readonly targets: readonly ConvertTarget[];
  readonly onDone: () => void;
  readonly unstarted?: UnstartedHarness;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<ChatHarnessId | null>(firstAvailable(targets));
  const [carry, setCarry] = useState(runsOn?.pending?.carryConversation ?? runsOn?.carryConversation ?? true);
  const current = targets.find((target) => target.state === 'current');
  const chosen = targets.find((target) => target.harness.id === picked && target.state === 'available');
  const convert = useMutation({
    mutationFn: async (harness: ChatHarnessId) => {
      // No session yet: the pick is the chat's own (it starts one on the harness, or holds the pick).
      if (sessionId === null || runsOn === null) {
        await unstarted?.onPick(harness);
        return null;
      }
      return api.setCodeSessionRunsOn(sessionId, {
        ...runsOnRequestFor(harness),
        ...(carry === runsOn.carryConversation ? {} : { carryConversation: carry }),
      });
    },
    onSuccess: async (answer, harness) => {
      if (sessionId !== null) await client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] });
      await client.invalidateQueries({ queryKey: CHAT_HARNESSES_KEY });
      const name = targets.find((target) => target.harness.id === harness)?.harness.name ?? harness;
      toast.show({
        title:
          answer?.pending === undefined
            ? t('code.agent.convert.done', { name })
            : t('code.agent.convert.doneAfter', { name }),
      });
      onDone();
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.convert.failed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const takes = chosen === undefined ? [] : carriesOf(chosen.harness);
  return (
    <Stack gap="4">
      {current === undefined ? null : (
        <Text size="sm">{t('code.agent.convert.current', { name: current.harness.name })}</Text>
      )}
      <RadioGroup<ChatHarnessId>
        label={t('code.agent.convert.target')}
        value={picked}
        onChange={setPicked}
        options={targets
          .filter((target) => target.state !== 'current')
          .map((target) => ({
            value: target.harness.id,
            label: t('code.agent.convert.option', { name: target.harness.name }),
            disabled: target.state !== 'available',
            description:
              target.refusal === null
                ? t('code.agent.convert.optionDescription', { description: target.harness.description })
                : target.refusal.kind === 'elsewhere'
                  ? t('code.agent.convert.elsewhere')
                  : t('code.agent.convert.refused', { reason: target.refusal.detail }),
          }))}
      />
      {chosen === undefined ? (
        <Callout tone="neutral">{t('code.agent.convert.noneAvailable')}</Callout>
      ) : (
        <Stack gap="2">
          <Text size="sm" weight="semibold">
            {t('code.agent.convert.carries', { name: chosen.harness.name })}
          </Text>
          <Stack as="ul" gap="1">
            {takes.map((carry) => (
              <Box as="li" key={carry}>
                <Text size="sm">{t(`code.agent.convert.carry.${carry}`)}</Text>
              </Box>
            ))}
            <Box as="li">
              <Text size="sm">{t('code.agent.convert.staysHere')}</Text>
            </Box>
          </Stack>
          {runsOn !== null && chosen.harness.carries.includes('conversation') && chosen.harness.id !== 'cuck-code' ? (
            <Switch
              label={t('code.agent.convert.carryConversation', { name: chosen.harness.name })}
              description={t('code.agent.convert.carryConversationDescription')}
              checked={carry}
              onChange={setCarry}
            />
          ) : null}
        </Stack>
      )}
      {running ? (
        <Text size="sm" tone="muted">
          {t('code.agent.convert.afterReply')}
        </Text>
      ) : null}
      <Inline gap="2" justify="end" wrap>
        <Button variant="secondary" onClick={onDone}>
          {t('code.agent.convert.cancel')}
        </Button>
        <Button
          disabled={chosen === undefined}
          loading={convert.isPending}
          onClick={() => {
            if (chosen !== undefined) convert.mutate(chosen.harness.id);
          }}
        >
          {chosen === undefined
            ? t('code.agent.convert.confirmNone')
            : t('code.agent.convert.confirm', { name: chosen.harness.name })}
        </Button>
      </Inline>
    </Stack>
  );
}
