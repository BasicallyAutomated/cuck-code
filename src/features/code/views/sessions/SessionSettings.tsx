/**
 * The open session's settings (2026-11-26; CodeSession.commands / machinesOff): how its commands run (the
 * sandbox without the network, with it, or free) and which machines its agent may use. Every machine is ticked until
 * the person unticks it; the agent's machine tools then never list, run on or copy to it, and its subagents follow the
 * same list. Its own supervisor switches over the project's (./SessionProtections.tsx). A gear beside the pin in the session's header (the agent pane, a chat's header, the phone's header).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CheckboxGroup, FormDialog, IconButton, RadioGroup, Stack, Switch, Text, useToast } from '@cuckcode/ui';
import {
  CODE_COMMAND_MODES,
  DEFAULT_COMMAND_MODE,
  type CodeCommandMode,
  type CodeSession,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import type { AgentController } from '../../state/agent.ts';
import { useAgentState } from '../../state/workspace.ts';
import type { ProtectionLayer } from '../project-settings/protection-layer.ts';
import { SessionProtections } from './SessionProtections.tsx';
import { SessionTimers } from './SessionTimers.tsx';
import { ClaudeConversations } from './ClaudeConversations.tsx';

/** A mode's strings key (a key cannot hold the mode's dash). */
const MODE_KEY = { sandbox: 'sandbox', 'sandbox-net': 'sandboxNet', free: 'free' } as const satisfies Record<
  CodeCommandMode,
  string
>;

export function OpenSessionSettings({ agent }: { readonly agent: AgentController }) {
  const t = useCopy();
  const state = useAgentState(agent);
  const [open, setOpen] = useState(false);
  const session = state.session;
  // A server older than the fields has nothing to set.
  if (session === null || session.status === 'closed' || session.machinesOff === undefined) return null;
  return (
    <>
      <IconButton
        icon="settings"
        variant="ghost"
        size="sm"
        label={t('code.agent.limits.open')}
        disabled={state.status !== 'ready'}
        onClick={() => {
          setOpen(true);
        }}
      />
      {open ? (
        <SessionSettingsDialog
          session={session}
          agent={agent}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function SessionSettingsDialog({
  session,
  agent,
  onClose,
}: {
  readonly session: CodeSession;
  readonly agent: AgentController;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const [commands, setCommands] = useState<CodeCommandMode>(session.commands ?? DEFAULT_COMMAND_MODE);
  const [off, setOff] = useState<readonly string[]>(session.machinesOff ?? []);
  const [protections, setProtections] = useState<ProtectionLayer>(session.protections ?? {});
  // Auto Resume and Account Cycling (CodeSession.autoResume / accountCycling); a server older than the fields has
  // neither: the switch shows off, disabled, and sends nothing.
  const [autoResume, setAutoResume] = useState(session.autoResume === true);
  const [accountCycling, setAccountCycling] = useState(session.accountCycling === true);
  const recoverySupported = session.autoResume !== undefined || session.accountCycling !== undefined;
  const [pending, setPending] = useState(false);
  const machines = useQuery({
    queryKey: ['code', 'session-settings', 'machines'],
    queryFn: ({ signal }) => api.listMachines({ signal }),
  });
  const listed = machines.data?.machines ?? [];
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('code.agent.limits.title')}
      description={t('code.agent.limits.description')}
      submitLabel={t('code.agent.limits.save')}
      pending={pending}
      onSubmit={() => {
        setPending(true);
        void agent
          .setLimits({
            commands,
            // Ids no longer listed (an unpaired machine) are kept: they stay off if it comes back.
            machinesOff: off,
            // A server older than the field has no chat switches to set.
            ...(session.protections === undefined ? {} : { protections }),
            // A server older than the recovery fields: send nothing about them.
            ...(session.autoResume === undefined ? {} : { autoResume }),
            ...(session.accountCycling === undefined ? {} : { accountCycling }),
          })
          .then(() => {
            toast.show({ title: t('code.agent.limits.saved'), tone: 'success' });
            onClose();
          })
          .catch((error: unknown) => {
            toast.show({
              title: t('code.agent.limits.failed'),
              description: t(`errors.code.${toApiErrorBody(error).code}`),
              tone: 'danger',
            });
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      <Stack gap="4">
        <RadioGroup<CodeCommandMode>
          id="session-settings-commands"
          label={t('code.agent.limits.commands')}
          description={t('code.agent.limits.commandsDescription')}
          value={commands}
          onChange={setCommands}
          options={CODE_COMMAND_MODES.map((value) => ({
            value,
            label: t(`code.agent.limits.modes.${MODE_KEY[value]}.label`),
            description: t(`code.agent.limits.modes.${MODE_KEY[value]}.description`),
          }))}
        />
        {session.sandboxAvailable === false ? <Text tone="muted">{t('code.agent.limits.noSandbox')}</Text> : null}
        {/* A Claude Code chat: which of its conversations the next reply continues (./ClaudeConversations.tsx). */}
        {session.engine?.kind === 'claude-code' ? <ClaudeConversations sessionId={session.id} /> : null}
        {listed.length === 0 ? (
          <Text tone="muted">
            {machines.isPending ? t('code.agent.limits.loadingMachines') : t('code.agent.limits.noMachines')}
          </Text>
        ) : (
          <CheckboxGroup
            label={t('code.agent.limits.machines')}
            description={t('code.agent.limits.machinesDescription')}
            groups={[
              {
                id: 'machines',
                options: listed.map((machine) => ({
                  value: machine.id,
                  label: t('code.agent.limits.machineOption', { name: machine.name }),
                })),
              },
            ]}
            value={listed.filter((machine) => !off.includes(machine.id)).map((machine) => machine.id)}
            onChange={(ticked) => {
              const unlisted = off.filter((id) => !listed.some((machine) => machine.id === id));
              setOff([
                ...unlisted,
                ...listed.filter((machine) => !ticked.includes(machine.id)).map((machine) => machine.id),
              ]);
            }}
          />
        )}
        {session.protections === undefined ? null : (
          <SessionProtections projectId={session.projectId} value={protections} onChange={setProtections} />
        )}
        {/* Auto Resume and Account Cycling (2026-12-13): absent on an older server, then off and disabled. */}
        <Switch
          id="session-settings-auto-resume"
          label={t('code.agent.limits.autoResume.label')}
          description={t('code.agent.limits.autoResume.description')}
          checked={recoverySupported && autoResume}
          disabled={!recoverySupported}
          onChange={setAutoResume}
        />
        <Switch
          id="session-settings-account-cycling"
          label={t('code.agent.limits.accountCycling.label')}
          description={t('code.agent.limits.accountCycling.description')}
          checked={recoverySupported && accountCycling}
          disabled={!recoverySupported}
          onChange={setAccountCycling}
        />
        <SessionTimers sessionId={session.id} />
      </Stack>
    </FormDialog>
  );
}
