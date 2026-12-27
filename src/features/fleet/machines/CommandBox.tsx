/**
 * L.20: run one command on a machine (POST /v1/machines/:machineId/commands), on the road its job needs. A tool call
 * runs in the folder named, in a lease of its own (on an AutoHUB agent: its tool-host on the LAN, or relayed by the
 * hub); a shell runs over an AutoHUB agent's own SSH, at Full, for shells, services and machine settings. The server
 * decides every one; this only offers a shell where the hub offers the agent's SSH.
 */
import { Button, CodeBlock, Heading, Inline, Select, Stack, Text, TextField } from '@cuckcode/ui';
import { useState } from 'react';
import type { MachineCommandJob, MachineEntry, RunMachineCommandResult } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useRunCommand } from './use-machines.ts';

export function CommandBox({ machine }: { readonly machine: MachineEntry }) {
  const t = useCopy();
  const run = useRunCommand(machine.id);
  // An SSH machine runs both over its SSH from here: a shell (Full) in its folder, a tool call in its folder by default.
  const isSsh = machine.ssh !== undefined;
  const shellOffered = machine.hub?.routes.includes('ssh') === true || isSsh;
  // A shell needs Full here (the level this person holds AND the machine's own ceiling): below it, the box opens on a
  // tool call, and choosing Shell says what to change instead of answering 403 (overnight 2026-11-19).
  const atFull = machine.level === 'full' && (machine.ceiling === undefined || machine.ceiling === 'full');
  const [job, setJob] = useState<MachineCommandJob>(shellOffered && atFull ? 'shell' : 'tool');
  const [command, setCommand] = useState('');
  const [root, setRoot] = useState('');
  const [result, setResult] = useState<RunMachineCommandResult | null>(null);
  const shellBlocked = job === 'shell' && !atFull;
  const ready = !shellBlocked && command.trim() !== '' && (job === 'shell' || isSsh || root.trim() !== '');
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('machines.command.title')}
      </Heading>
      {shellOffered ? (
        <Select<MachineCommandJob>
          label={t('machines.command.job')}
          description={t(`machines.command.jobHint.${job}`)}
          value={job}
          options={[
            { value: 'shell', label: t('machines.command.shell') },
            { value: 'tool', label: t('machines.command.tool') },
          ]}
          onChange={setJob}
        />
      ) : null}
      {shellBlocked ? (
        <Text size="sm" tone="subtle">
          {t('machines.command.needsFull')}
        </Text>
      ) : null}
      <TextField label={t('machines.command.command')} value={command} onChange={setCommand} />
      {job === 'tool' ? (
        <TextField
          label={t('machines.command.root')}
          description={t('machines.command.rootHint')}
          {...(machine.ssh === undefined ? {} : { placeholder: machine.ssh.folder as CopyText })}
          value={root}
          onChange={setRoot}
        />
      ) : null}
      <Inline gap="2">
        <Button
          size="sm"
          variant="secondary"
          loading={run.isPending}
          disabled={!ready}
          onClick={() => {
            run.mutate(
              { command: command.trim(), job, ...(job === 'tool' && root.trim() !== '' ? { root: root.trim() } : {}) },
              { onSuccess: setResult },
            );
          }}
        >
          {t('machines.command.run')}
        </Button>
      </Inline>
      {result === null ? null : (
        <Stack gap="1">
          <Text size="sm" tone="subtle">
            {result.ran
              ? t('machines.command.ran', {
                  road: t(`machines.command.road.${result.road}`),
                  code: result.exitCode === null ? '—' : String(result.exitCode),
                })
              : t('machines.command.notRun', { road: t(`machines.command.road.${result.road}`) })}
          </Text>
          {result.output === '' ? null : <CodeBlock code={result.output}>{result.output}</CodeBlock>}
        </Stack>
      )}
    </Stack>
  );
}
