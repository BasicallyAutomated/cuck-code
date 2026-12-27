/**
 * AgentComposer — a coding agent's message box: ComposerField with one ComposerAction (Send ↔ Stop in place, so
 * focus never drops on the swap) and, under it, the session's permission mode (PermissionModeSelect). With
 * `options` (the chat kit's ComposerMenu, A2.40) the mode is one of that menu's rows instead, and the composer is one
 * line: `leading` · the text · `options` · Send. Enter sends and Shift+Enter breaks the line, except while an input
 * method composes, and except with `enterSends` off (touch, or Send on Enter off: Enter is a newline, the button
 * sends); Escape stops a running agent. Ctrl/⌘ + . opens `options`, Ctrl/⌘ + Shift + M opens it on the models
 * (./options-control.ts).
 *
 * With `onCommand`, a message that names a command of the registry (`/stop`, `/safeword`, `/mode plan`: ./command.ts)
 * goes to it instead of being sent; one the host does not handle (it answers false) is sent as a message. A command
 * also runs while the agent works (`/stop` then is the Stop button).
 *
 * With `steer`, a message can be sent while the agent works (the host lands it between the agent's steps): Enter
 * sends it, and the send slot (ComposerSendSlot, every chat's) shows "Send now" beside Stop the whole time, pressable
 * once there is text (2026-11-29). Stop stays where it was, so focus never jumps.
 */
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { t } from '../../adapters/strings.ts';
import { createCompositionTracker, isImeComposing } from '../../lib/ime.ts';
import type { AgentComposerProps } from '../../types.ts';
import { ComposerSendSlot } from '../../ComposerSendSlot/ComposerSendSlot.tsx';
import { ComposerField } from '../../ComposerField/ComposerField.tsx';
import { PermissionModeSelect } from '../PermissionModeSelect/PermissionModeSelect.tsx';
import { composerCommand } from './command.ts';
import { ComposerOptionsControlContext, optionsShortcut, type ComposerOptionsControl } from './options-control.ts';
import styles from './AgentComposer.module.css';

export function AgentComposer({
  label,
  value,
  onChange,
  onSend,
  onStop,
  onCommand,
  running = false,
  steer = false,
  enterSends = true,
  placeholder,
  disabled = false,
  mode,
  onModeChange,
  modes,
  options,
  leading,
  suggest,
  sendable = false,
  sendLabel = t('ui.chat.sendSlot.send'),
  stopLabel = t('ui.chat.sendSlot.stop'),
  editor,
  fieldShortcuts,
  canSend = true,
  actionRef,
  midTurnLabel,
  accent,
  ref,
}: AgentComposerProps) {
  const [composition] = useState(createCompositionTracker);
  useEffect(
    () => () => {
      composition.dispose();
    },
    [composition],
  );
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsView, setOptionsView] = useState<string | null>(null);
  const control = useMemo<ComposerOptionsControl>(
    () => ({ open: optionsOpen, onOpenChange: setOptionsOpen, view: optionsView, onViewChange: setOptionsView }),
    [optionsOpen, optionsView],
  );
  const empty = value.trim() === '' && !sendable;
  const send = (): void => {
    if (disabled || empty || !canSend) return;
    const invocation = onCommand === undefined ? null : composerCommand(value);
    const ran = invocation === null ? false : (onCommand?.(invocation) ?? false);
    if (ran !== false) {
      // It ran: the field clears, or holds what the command put there (`/prompt`: a saved prompt's text).
      onChange(ran === true ? '' : ran);
      return;
    }
    // While the agent works, a message waits unless the host takes it as a steer (it lands between the agent's steps).
    if (running && !steer) return;
    onSend();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (suggest?.onKeyDown(event) === true) return;
    if (isImeComposing(event, composition.ref)) return;
    if (event.key === 'Escape' && running) {
      event.preventDefault();
      onStop();
      return;
    }
    const view = options === undefined ? undefined : optionsShortcut(event);
    if (view !== undefined) {
      event.preventDefault();
      setOptionsView(view);
      setOptionsOpen(true);
      return;
    }
    if (!enterSends) return;
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    send();
  };
  return (
    <div className={styles['agent-composer']} data-ui="agent-composer">
      <ComposerField
        label={label}
        value={value}
        onChange={(next) => {
          onChange(next);
          suggest?.onChange(next);
        }}
        {...suggest?.fieldProps}
        onKeyDown={onKeyDown}
        onCompositionStart={composition.onCompositionStart}
        onCompositionEnd={composition.onCompositionEnd}
        enterKeyHint={enterSends ? 'send' : 'enter'}
        disabled={disabled}
        {...(placeholder === undefined ? {} : { placeholder })}
        {...(ref === undefined ? {} : { ref })}
        {...(leading === undefined ? {} : { leading })}
        {...(editor === undefined ? {} : { editor })}
        {...(fieldShortcuts === undefined ? {} : { 'aria-keyshortcuts': fieldShortcuts })}
        {...(accent === undefined ? {} : { accent })}
        actions={
          <>
            {options === undefined ? null : (
              <ComposerOptionsControlContext value={control}>{options}</ComposerOptionsControlContext>
            )}
            <ComposerSendSlot
              running={running}
              midTurn={steer}
              canSend={!empty && !disabled && canSend}
              {...(actionRef === undefined ? {} : { actionRef })}
              {...(midTurnLabel === undefined ? {} : { midTurnLabel })}
              onSend={send}
              onStop={onStop}
              sendLabel={sendLabel}
              stopLabel={stopLabel}
              enterSends={enterSends}
            />
          </>
        }
      />
      {options !== undefined || mode === undefined || onModeChange === undefined ? null : (
        <div className={styles['mode']}>
          <PermissionModeSelect
            label={t('ui.codeWorkspace.composer.mode')}
            value={mode}
            onChange={onModeChange}
            disabled={running}
            {...(modes === undefined ? {} : { modes })}
          />
        </div>
      )}
      {suggest?.popup}
    </div>
  );
}
