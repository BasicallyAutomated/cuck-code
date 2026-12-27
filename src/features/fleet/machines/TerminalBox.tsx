/**
 * L.20 (cc232): an interactive terminal on an AutoHUB agent, over its own SSH (POST /v1/machines/:machineId/terminals).
 * The hub grants a Full lease of its own for it; the terminal streams like a Code terminal (the shared realtime
 * client, src/app/code/terminal/), and closing it, or its shell exiting, ends the lease. Offered only where the hub
 * offers the agent's SSH; the server decides the rest.
 *
 * "This machine" (the one the app runs on, `HUB_DEVICE_ID`) has the same box (`host`): a shell where the app runs,
 * which only the person opens themselves (server/features/machines/host-terminal.ts).
 */
import { Button, Heading, Inline, Stack, Terminal, Text } from '@cuckcode/ui';
import { createRealtimeTransport, type WorkspaceTerminal } from '@cuckcode/ui/code';
import { useEffect, useRef, useState } from 'react';
import type { MachineEntry } from '../../../api/contract/index.ts';
import { followTerminal } from '../../../app/code/terminal/follow-terminal.ts';
import { createTerminalLink } from '../../../app/code/terminal/terminal-link.ts';
import { useCopy } from '../../../copy/index.ts';
import { useMachineTerminal } from './use-machines.ts';

interface Open {
  readonly terminal: WorkspaceTerminal;
  readonly dispose: () => void;
}

export function TerminalBox({
  machine,
  host = false,
}: {
  readonly machine: Pick<MachineEntry, 'id' | 'name'>;
  /** This machine's own shell: its hint says what it is and who opens it. */
  readonly host?: boolean;
}) {
  const t = useCopy();
  const { api, open, close } = useMachineTerminal(machine.id);
  const [current, setCurrent] = useState<Open | null>(null);
  const [ended, setEnded] = useState<{ readonly code: number | null } | null>(null);
  const live = useRef<Open | null>(null);
  useEffect(
    () => () => {
      // Leaving the panel ends the terminal (and so its lease): nothing keeps a shell open behind the page.
      const held = live.current;
      live.current = null;
      if (held !== null) void held.terminal.close().finally(held.dispose);
    },
    [],
  );
  const start = async (): Promise<void> => {
    const view = await open.mutateAsync({ cols: 100, rows: 30 });
    const link = createTerminalLink(api);
    const { terminal } = followTerminal(createRealtimeTransport(link), view, () =>
      close(view.id).then(() => undefined),
    );
    const held: Open = { terminal, dispose: link.dispose };
    live.current = held;
    setEnded(null);
    setCurrent(held);
    terminal.onExit((code) => {
      setEnded({ code });
    });
  };
  const stop = async (): Promise<void> => {
    const held = live.current;
    live.current = null;
    setCurrent(null);
    if (held !== null) await held.terminal.close().finally(held.dispose);
  };
  const name = t('machines.terminal.name', { machine: machine.name });
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('machines.terminal.title')}
      </Heading>
      <Text size="sm" tone="subtle">
        {host ? t('machines.terminal.hostHint') : t('machines.terminal.hint')}
      </Text>
      <Inline gap="2">
        {current === null ? (
          <Button size="sm" variant="secondary" loading={open.isPending} onClick={() => void start()}>
            {t('machines.terminal.open')}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => void stop()}>
            {t('machines.terminal.close')}
          </Button>
        )}
      </Inline>
      {current === null ? null : (
        <Terminal
          key={current.terminal.id}
          label={name}
          source={current.terminal.output}
          initialOutput={current.terminal.scrollback()}
          onInput={(data) => {
            current.terminal.input(data);
          }}
          onResize={({ cols, rows }) => {
            current.terminal.resize(cols, rows);
          }}
        />
      )}
      {ended === null ? null : (
        <Text size="sm" tone="subtle">
          {t('machines.terminal.ended', { code: ended.code === null ? '—' : String(ended.code) })}
        </Text>
      )}
    </Stack>
  );
}
