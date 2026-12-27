/**
 * The session header's "Runs on" control (ledger L.23, the LAN swarm): where this session's turns run, here or on a
 * paired computer's engine (its Claude Code or OpenCode, in one of its folders, under what it allows this computer:
 * Direct or Full), and a dialog that moves it there or back. The transcript, the approvals and the costs stay on this
 * computer. A peer that went away shows as unavailable (its last turn did not finish), never as done.
 *
 * An SSH machine is a choice too (docs/architecture/ssh-machines.md § Sessions): the turns stay here and the session's
 * TOOLS run on that machine over SSH, in its projects folder or a folder inside it.
 *
 * Here, the turns are answered by this app's agent or, for a project with a Claude account, by Claude Code as that
 * account (its usage, not the API): the label says which. A session that ran on Claude Code (here, or in a terminal
 * and read in) shows its Claude Code side: "Continue in terminal" gives the exact command that reopens it there, and a
 * session started in a terminal says that a message here continues it. While the account is out and the project
 * continues on the API, that is said too.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { CodeSessionClaudeCode, CodeSessionRunsOn, ExternalEngineKind } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Badge, Button, Callout, CopyButton, Dialog, Inline, Select, Stack, Text, TextField } from '@cuckcode/ui';

/** Convert harness: its own chunk, loaded when the dialog first opens (it is mounted only while open). */
const ConvertHarnessDialog = lazy(() =>
  import('../../../../app/code/harness/ConvertHarnessDialog.tsx').then((module) => ({
    default: module.ConvertHarnessDialog,
  })),
);

const ENGINES: readonly ExternalEngineKind[] = ['claude-code', 'opencode'];
const HERE = 'here';
const AUTO = 'auto';
/** An SSH machine's option value: `machine:<id>` (never an instance id, which has no colon). */
const MACHINE = 'machine:';

const runsOnKey = (sessionId: string) => ['code', 'session-runs-on', sessionId] as const;
const peerFoldersKey = (sessionId: string, instance: string) =>
  ['code', 'session-peer-folders', sessionId, instance] as const;

/**
 * The folders the chosen computer lists for this one (asked of it now; `auto`: every paired one), as the folder
 * choices. The person picks; nothing is typed. A computer that lets this one go only to Sandbox lists none, and says so.
 */
function FolderPicker({
  sessionId,
  instance,
  folder,
  onChange,
}: {
  readonly sessionId: string;
  readonly instance: string;
  readonly folder: string;
  readonly onChange: (folder: string) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: peerFoldersKey(sessionId, instance),
    queryFn: ({ signal }) => api.getCodeSessionPeerFolders(sessionId, { instance }, { signal }),
  });
  const instances = query.data?.instances ?? [];
  const several = instances.filter((entry) => entry.folders.length > 0).length > 1;
  const options = instances.flatMap((entry) =>
    entry.folders.map((path) => ({
      value: path,
      // A path is the computer's own text, shown as it is.
      label: several ? t('code.agent.runsOn.folderOptionOn', { path, name: entry.name }) : (path as CopyText),
    })),
  );
  const unique = options.filter((option, index) => options.findIndex((o) => o.value === option.value) === index);
  const first = unique[0]?.value;
  const listed = unique.some((option) => option.value === folder);
  const answered = query.data !== undefined;
  // The first folder listed is the default; a folder the list does not have is not kept.
  useEffect(() => {
    if (!answered || listed) return;
    onChange(first ?? '');
  }, [answered, listed, first, onChange]);
  if (query.data === undefined)
    return (
      <Text size="sm" tone="muted">
        {t('code.agent.runsOn.foldersLoading')}
      </Text>
    );
  if (first === undefined)
    return (
      <Callout tone="neutral">
        <Stack gap="1">
          <Text size="sm">{t('code.agent.runsOn.noFolders')}</Text>
          {instances.flatMap((entry) =>
            entry.reason === null
              ? []
              : [
                  <Text key={entry.instanceId} size="sm" tone="muted">
                    {t('code.agent.runsOn.noFoldersReason', { name: entry.name, reason: entry.reason })}
                  </Text>,
                ],
          )}
        </Stack>
      </Callout>
    );
  return (
    <Select
      label={t('code.agent.runsOn.folder')}
      description={t('code.agent.runsOn.folderHint')}
      value={folder}
      options={unique}
      onChange={onChange}
    />
  );
}

function MoveDialog({
  sessionId,
  current,
  open,
  onOpenChange,
}: {
  readonly sessionId: string;
  readonly current: CodeSessionRunsOn;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const [instance, setInstance] = useState<string>(
    current.machine === null ? (current.peer?.instanceId ?? HERE) : `${MACHINE}${current.machine.machineId}`,
  );
  const [engine, setEngine] = useState<ExternalEngineKind>(current.peer?.engine ?? 'claude-code');
  const [folder, setFolder] = useState(current.peer?.folder ?? '');
  const machine = instance.startsWith(MACHINE)
    ? current.machineChoices.find((choice) => `${MACHINE}${choice.machineId}` === instance)
    : undefined;
  const [machineFolder, setMachineFolder] = useState(current.machine?.folder ?? '');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const here = instance === HERE;
  const options = [
    { value: HERE, label: t('code.agent.runsOn.here') },
    ...current.choices.map((choice) => ({
      value: choice.instanceId,
      label: t('code.agent.runsOn.instanceOption', { name: choice.name }),
    })),
    ...(current.choices.length > 1 ? [{ value: AUTO, label: t('code.agent.runsOn.instanceAuto') }] : []),
    ...current.machineChoices.map((choice) => ({
      value: `${MACHINE}${choice.machineId}`,
      label: t('code.agent.runsOn.machineOption', { name: choice.name }),
    })),
  ];
  const chosenFolder = machine === undefined ? '' : machineFolder.trim() === '' ? machine.folder : machineFolder.trim();
  const save = async (): Promise<void> => {
    setSaving(true);
    setFailure(null);
    try {
      const next = await api.setCodeSessionRunsOn(
        sessionId,
        machine !== undefined
          ? { peer: null, machine: { machineId: machine.machineId, folder: chosenFolder } }
          : here
            ? { peer: null, machine: null }
            : { peer: { instance, engine, folder: folder.trim() } },
      );
      // The header's query is keyed by `running` too (Move is offered only while the session is idle): write that
      // entry, then refetch every entry of this session's placement.
      client.setQueryData([...runsOnKey(sessionId), false], next);
      void client.invalidateQueries({ queryKey: runsOnKey(sessionId) });
      onOpenChange(false);
    } catch (error) {
      const body = toApiErrorBody(error);
      setFailure(body.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('code.agent.runsOn.moveTitle')}
      description={t('code.agent.runsOn.moveDescription')}
      footer={
        <Button
          variant="primary"
          loading={saving}
          disabled={!here && machine === undefined && folder.trim() === ''}
          onClick={() => {
            void save();
          }}
        >
          {t('code.agent.runsOn.save')}
        </Button>
      }
    >
      <Stack gap="3">
        {current.choices.length === 0 ? <Callout tone="neutral">{t('code.agent.runsOn.noPeers')}</Callout> : null}
        <Select label={t('code.agent.runsOn.instance')} value={instance} options={options} onChange={setInstance} />
        {machine === undefined ? null : (
          <TextField
            label={t('code.agent.runsOn.machineFolder')}
            description={t('code.agent.runsOn.machineFolderHint', { folder: machine.folder })}
            value={machineFolder}
            placeholder={machine.folder as CopyText}
            onChange={setMachineFolder}
          />
        )}
        {here || machine !== undefined || instance.startsWith(MACHINE) ? null : (
          <>
            <Select
              label={t('code.agent.runsOn.engine')}
              value={engine}
              options={ENGINES.map((value) => ({ value, label: t(`code.agent.runsOn.engines.${value}`) }))}
              onChange={setEngine}
            />
            <FolderPicker sessionId={sessionId} instance={instance} folder={folder} onChange={setFolder} />
          </>
        )}
        {failure === null ? null : (
          <div role="alert">
            <Callout tone="danger" icon="warning">
              {t('code.agent.runsOn.failed', { message: failure })}
            </Callout>
          </div>
        )}
      </Stack>
    </Dialog>
  );
}

/**
 * Who answers a session that runs here (2026-11-20): Claude Code as the project's Claude account (its usage), or
 * this app's own agent (the API pools). Which one is set per project in Settings › Claude Code accounts.
 */
function hereLabel(t: ReturnType<typeof useCopy>, engine: CodeSessionRunsOn['engine']) {
  if (engine.kind === 'claude-code') return t('code.agent.runsOn.claudeCode', { account: engine.account.label });
  if (engine.kind === 'harness')
    return t('code.agent.runsOn.harness', {
      name: t(`code.agent.harness.names.${engine.harness}`),
      account: engine.account.label,
    });
  if (engine.kind === 'refused')
    return engine.harness === undefined || engine.harness === 'claude-code'
      ? t('code.agent.runsOn.refused')
      : t('code.agent.runsOn.harnessRefused', { name: t(`code.agent.harness.names.${engine.harness}`) });
  return t('code.agent.runsOn.agent');
}

/**
 * The session's Claude Code side: where it started, "Continue in terminal" (the exact command, to copy), and for a
 * session started in a terminal, that a message here continues it ("Continue here").
 */
function ClaudeCodeSide({ side }: { readonly side: CodeSessionClaudeCode }) {
  const t = useCopy();
  const [showCommand, setShowCommand] = useState(false);
  return (
    <Stack gap="1">
      <Inline gap="2" align="center" wrap>
        <Text size="sm" tone="muted">
          {t(`code.agent.runsOn.claudeSide.started.${side.startedIn}`, { account: side.account.label })}
        </Text>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setShowCommand((shown) => !shown);
          }}
        >
          {t('code.agent.runsOn.claudeSide.continueInTerminal')}
        </Button>
      </Inline>
      {side.startedIn === 'terminal' ? (
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.claudeSide.continueHere')}
        </Text>
      ) : null}
      {showCommand ? (
        <Stack gap="1">
          <Text size="sm" tone="muted">
            {t('code.agent.runsOn.claudeSide.commandHint', { account: side.account.label })}
          </Text>
          <Inline gap="2" align="center" wrap>
            {/* A command is the app's own text, shown as it is. */}
            <Text size="sm" mono>
              {side.command as CopyText}
            </Text>
            <CopyButton value={side.command} label={t('code.agent.runsOn.claudeSide.copyCommand')} size="sm" />
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
}

/** "Runs on: <here | Bravo · Claude Code>", its state, and Move (disabled while the session answers). */
export function RunsOnControl({ sessionId, running }: { readonly sessionId: string; readonly running: boolean }) {
  const t = useCopy();
  const { api } = useServices();
  const [open, setOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const query = useQuery({
    queryKey: [...runsOnKey(sessionId), running],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId, { signal }),
  });
  const data = query.data;
  if (data === undefined) return null;
  const peer = data.peer;
  const onMachine = data.machine;
  return (
    <Stack gap="1">
      <Inline gap="2" align="center" wrap>
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.label')}
        </Text>
        <Text size="sm" weight="semibold">
          {onMachine !== null
            ? t('code.agent.runsOn.machine', { name: onMachine.name })
            : peer === null
              ? hereLabel(t, data.engine)
              : t('code.agent.runsOn.peer', { name: peer.name, engine: t(`code.agent.runsOn.engines.${peer.engine}`) })}
        </Text>
        {onMachine === null ? null : (
          <Badge tone={onMachine.state === 'ready' ? 'success' : 'warning'}>
            {t(`code.agent.runsOn.machineState.${onMachine.state}`)}
          </Badge>
        )}
        {peer === null ? null : (
          <Badge tone={peer.state === 'ready' ? 'success' : 'warning'}>
            {t(`code.agent.runsOn.state.${peer.state}`)}
          </Badge>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={running}
          onClick={() => {
            // Ask again: a machine added (or changed) since the header last fetched is offered at once.
            void query.refetch();
            setOpen(true);
          }}
        >
          {t('code.agent.runsOn.move')}
        </Button>
        {peer === null && onMachine === null ? (
          // One button for every harness (2026-11-29): the dialog lists them, says why one cannot answer here and
          // what comes along (./ConvertHarnessDialog.tsx). A pick while a reply runs takes over when it ends.
          <Button
            variant="ghost"
            size="sm"
            aria-haspopup="dialog"
            onClick={() => {
              setConverting(true);
            }}
          >
            {t('code.agent.runsOn.convert')}
          </Button>
        ) : null}
      </Inline>
      {onMachine?.state === 'unavailable' && onMachine.reason !== null ? (
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.machineUnavailable', { reason: onMachine.reason })}
        </Text>
      ) : null}
      {peer === null && onMachine === null && data.engine.kind === 'refused' ? (
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.refusedReason', { reason: data.engine.reason })}
        </Text>
      ) : null}
      {peer?.state === 'unavailable' && peer.reason !== null ? (
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.unavailable', { reason: peer.reason })}
        </Text>
      ) : null}
      {peer === null && onMachine === null && data.engine.kind === 'agent' && data.engine.ranOut !== undefined ? (
        <Text size="sm" tone="muted">
          {t('code.agent.runsOn.ranOut', {
            account: data.engine.ranOut.account.label,
            until: new Date(data.engine.ranOut.until).toLocaleString(),
          })}
        </Text>
      ) : null}
      {data.claudeCode === null ? null : <ClaudeCodeSide side={data.claudeCode} />}
      {open ? <MoveDialog sessionId={sessionId} current={data} open={open} onOpenChange={setOpen} /> : null}
      {converting ? (
        <Suspense fallback={null}>
          <ConvertHarnessDialog
            sessionId={sessionId}
            runsOn={data}
            running={running}
            open={converting}
            onOpenChange={setConverting}
          />
        </Suspense>
      ) : null}
    </Stack>
  );
}
