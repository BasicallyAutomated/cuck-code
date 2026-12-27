/**
 * UpdateStatus — an app update's state in one polite live line, a progress bar while it downloads, and the next
 * step (check / restart) as a button. Only composes library parts: it has no styles of its own.
 */
import { t } from '../adapters/strings.ts';
import { Button } from '../Button/Button.tsx';
import { ProgressBar } from '../ProgressBar/ProgressBar.tsx';
import { Inline } from '../Inline/Inline.tsx';
import { Stack } from '../Stack/Stack.tsx';
import { Text } from '../Text/Text.tsx';
import type { CopyText, UpdateStatusProps, UpdateStatusState } from '../types.ts';

function statusText(state: UpdateStatusState): CopyText {
  switch (state.kind) {
    case 'idle':
      return t('ui.updateStatus.idle', { version: state.currentVersion });
    case 'checking':
      return t('ui.updateStatus.checking');
    case 'upToDate':
      return t('ui.updateStatus.upToDate', { version: state.currentVersion });
    case 'downloading':
      return t('ui.updateStatus.downloading', { version: state.version });
    case 'ready':
      return t('ui.updateStatus.ready', { version: state.version });
    case 'installing':
      return t('ui.updateStatus.installing', { version: state.version });
    case 'failed':
      return t('ui.updateStatus.failed');
    case 'unavailable':
      return t('ui.updateStatus.unavailable');
  }
}

const CHECKABLE: ReadonlySet<UpdateStatusState['kind']> = new Set(['idle', 'checking', 'upToDate', 'failed']);

export function UpdateStatus({ state, onCheck, onRestart }: UpdateStatusProps) {
  const restartable = state.kind === 'ready' || state.kind === 'installing';
  return (
    <Stack gap="3">
      {/* One live line: each step is announced once, never the progress (the bar has its own value). */}
      <div role="status" data-ui="update-status">
        <Text tone={state.kind === 'failed' ? 'danger' : 'default'}>{statusText(state)}</Text>
      </div>
      {state.kind === 'downloading' ? (
        <ProgressBar
          label={t('ui.updateStatus.progress')}
          hideLabel
          value={state.totalBytes === null ? null : state.loadedBytes}
          max={state.totalBytes ?? 100}
        />
      ) : null}
      {restartable ? (
        <Inline>
          <Button variant="primary" loading={state.kind === 'installing'} onClick={onRestart}>
            {t('ui.updateStatus.restart')}
          </Button>
        </Inline>
      ) : onCheck !== undefined && CHECKABLE.has(state.kind) ? (
        <Inline>
          <Button variant="secondary" loading={state.kind === 'checking'} onClick={onCheck}>
            {t('ui.updateStatus.check')}
          </Button>
        </Inline>
      ) : null}
    </Stack>
  );
}
