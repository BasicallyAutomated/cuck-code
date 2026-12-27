/**
 * Terminal mode's three pieces (./use-terminal-mode.ts): the header's switch, the pane that takes the chat's place
 * while it shows (the harness's own terminal, with what runs in it and End terminal session above it), and the note
 * over the composer while the terminal runs behind the chat (the composer waits: one writer at a time).
 *
 * The pane renders its four states: opening (loading), a refused open (error, with Try again), ended (empty, with
 * Open the terminal again) and the running terminal (populated).
 */
import {
  Button,
  Callout,
  EmptyState,
  ErrorState,
  IconButton,
  Inline,
  Skeleton,
  Stack,
  Terminal,
  Text,
} from '@cuckcode/ui';
import type { CopyText } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import type { TerminalMode } from './use-terminal-mode.ts';
import styles from './terminal-mode.module.css';

function useHarnessName(mode: TerminalMode): CopyText {
  const t = useCopy();
  return mode.harness === 'claude-code' ? t('code.agent.terminalMode.claudeCode') : t('code.agent.terminalMode.cuck');
}

/** The header's switch: the chat in its harness's terminal, or the chat again (the terminal keeps running). */
export function TerminalModeSwitch({ mode, running }: { readonly mode: TerminalMode; readonly running: boolean }) {
  const t = useCopy();
  if (!mode.offered) return null;
  const label = mode.showing
    ? t('code.agent.terminalMode.showChat')
    : mode.live
      ? t('code.agent.terminalMode.showTerminal')
      : mode.harness === 'claude-code'
        ? t('code.agent.terminalMode.openClaude')
        : t('code.agent.terminalMode.openCuck');
  return (
    <IconButton
      icon="terminal"
      variant="ghost"
      size="sm"
      label={label}
      pressed={mode.showing}
      // A reply that runs is the session's writer until it ends: the terminal opens after it.
      disabled={mode.opening || (running && !mode.live)}
      onClick={() => {
        mode.toggle();
      }}
    />
  );
}

/** What takes the chat's place while the terminal shows. */
export function TerminalModePane({ mode }: { readonly mode: TerminalMode }) {
  const t = useCopy();
  const harness = useHarnessName(mode);
  const terminal = mode.terminal;
  if (terminal === null) {
    if (mode.opening || mode.live)
      return (
        <div className={styles['pane']} aria-busy="true">
          <Text tone="muted" size="sm">
            {t('code.agent.terminalMode.opening')}
          </Text>
          <Skeleton lines={4} />
        </div>
      );
    if (mode.openError !== null)
      return (
        <div className={styles['pane']}>
          <ErrorState
            compact
            title={t('code.agent.terminalMode.openFailed', { reason: t(`errors.code.${mode.openError.code}`) })}
            error={mode.openError}
            onRetry={() => {
              mode.toggle();
            }}
          />
        </div>
      );
    return (
      <div className={styles['pane']}>
        <EmptyState
          icon="terminal"
          title={t('code.agent.terminalMode.ended')}
          description={t('code.agent.terminalMode.endedDescription')}
          action={
            <Button
              size="sm"
              variant="secondary"
              icon="terminal"
              onClick={() => {
                mode.toggle();
              }}
            >
              {t('code.agent.terminalMode.openAgain')}
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div className={styles['pane']}>
      <div className={styles['bar']}>
        <Text tone="muted" size="sm">
          {t('code.agent.terminalMode.running', { harness })}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          icon="stop"
          loading={mode.ending}
          onClick={() => {
            mode.end();
          }}
        >
          {t('code.agent.terminalMode.end')}
        </Button>
      </div>
      <div className={styles['screen']}>
        <Terminal
          key={terminal.id}
          label={t('code.agent.terminalMode.terminalLabel', { harness })}
          source={terminal.output}
          initialOutput={terminal.scrollback()}
          onInput={(data) => {
            terminal.input(data);
          }}
          onResize={({ cols, rows }) => {
            terminal.resize(cols, rows);
          }}
        />
      </div>
    </div>
  );
}

/** Over the composer while the terminal runs behind the chat: why the composer waits, and the two ways on. */
export function TerminalModeNotice({ mode }: { readonly mode: TerminalMode }) {
  const t = useCopy();
  if (!mode.live || mode.showing) return null;
  return (
    <div role="status">
      <Callout tone="neutral" icon="terminal">
        <Stack gap="2" align="start">
          <Text size="sm">{t('code.agent.terminalMode.notice')}</Text>
          <Inline gap="2" wrap>
            <Button
              size="sm"
              variant="secondary"
              icon="terminal"
              onClick={() => {
                mode.toggle();
              }}
            >
              {t('code.agent.terminalMode.showTerminal')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={mode.ending}
              onClick={() => {
                mode.end();
              }}
            >
              {t('code.agent.terminalMode.end')}
            </Button>
          </Inline>
        </Stack>
      </Callout>
    </div>
  );
}
