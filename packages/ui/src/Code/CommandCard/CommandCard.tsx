/**
 * CommandCard — a command the agent runs (a `command` part; props: ../../types.ts). A PartCard with the command line
 * in the mono face, its status in words, where it runs, its exit code and how long it took, then its output in an
 * OutputLog (following the newest line while it runs: `output` is the live `code.output` text, else the part's own
 * tail). While it runs, Stop sends the `stop` action (the reply stream's cancel).
 */
import { t } from '../../adapters/strings.ts';
import type { CommandStatus } from '../../contract/app-contract.generated.ts';
import type { ActionSpec, CommandCardProps, MetaItem, Tone } from '../../types.ts';
import { formatElapsedMs } from '../../Chart/format.ts';
import { OutputLog } from '../OutputLog/OutputLog.tsx';
import { PartCard } from '../PartCard/PartCard.tsx';

const TONES: Readonly<Record<CommandStatus, Tone>> = {
  pending: 'neutral',
  running: 'accent',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  timed_out: 'warning',
  denied: 'neutral',
};

export function CommandCard({ part, onAction, busy = false, output }: CommandCardProps) {
  const running = part.status === 'running';
  const text = output ?? part.output;
  const meta: MetaItem[] = [
    { id: 'cwd', label: t('ui.code.parts.command.cwd', { cwd: part.cwd }), mono: true },
    ...(part.exitCode === null
      ? []
      : [{ id: 'exit', label: t('ui.code.parts.command.exitCode', { code: String(part.exitCode) }) }]),
    ...(part.durationMs === null ? [] : [{ id: 'duration', label: formatElapsedMs(part.durationMs) }]),
  ];
  const actions: ActionSpec[] =
    running && onAction !== undefined
      ? [
          {
            id: 'stop',
            label: t('ui.code.parts.command.stop'),
            icon: 'stop',
            ...(busy ? { loading: true } : {}),
            onSelect: () => {
              onAction({ kind: 'stop' });
            },
          },
        ]
      : [];

  return (
    <PartCard
      icon="terminal"
      kind={t('ui.code.parts.kind.command')}
      subject={part.command}
      mono
      status={{ tone: TONES[part.status], label: t(`ui.code.parts.command.status.${part.status}`) }}
      meta={meta}
      actions={actions}
    >
      {text === '' && !running ? null : (
        <OutputLog
          label={t('ui.code.parts.command.output', { command: part.command })}
          text={text}
          streaming={running}
        />
      )}
    </PartCard>
  );
}
