/**
 * ComposerSendSlot — the composer's send slot, one look in every chat (props and when to use it: ../types.ts).
 * Idle it is the ONE ComposerAction (Send, which becomes Stop in place, so focus never drops on the swap). While a
 * reply runs and the chat takes messages mid-turn (`midTurn`), a quieter Send sits before that Stop: the same words
 * and tooltip on every tab ("Send now: it lands between the agent's steps"), pressable once there is something to send.
 * Only the round accent button is the composer's action; the mid-turn Send is a secondary one beside it.
 */
import { useCopy } from '../adapters/strings.ts';
import type { ComposerSendSlotProps } from '../types.ts';
import { ComposerAction } from '../ComposerAction/ComposerAction.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { toAriaKeyShortcuts } from '../lib/keyboard.ts';
import { currentOs } from '../lib/os.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { Tooltip } from '../Tooltip/Tooltip.tsx';
import styles from './ComposerSendSlot.module.css';

export function ComposerSendSlot({
  running,
  midTurn = false,
  canSend,
  onSend,
  onStop,
  sendLabel,
  stopLabel,
  enterSends = true,
  actionRef,
  midTurnLabel,
}: ComposerSendSlotProps) {
  const t = useCopy();
  return (
    <span className={styles['slot']} data-ui="composer-send-slot">
      {running && midTurn ? (
        <Tooltip content={t('ui.chat.sendSlot.midTurnHint')}>
          <Pressable
            appearance="secondary"
            data-ui="composer-mid-turn-send"
            aria-label={midTurnLabel ?? t('ui.chat.sendSlot.midTurnSend')}
            aria-keyshortcuts={enterSends ? toAriaKeyShortcuts(['Enter'], currentOs()) : undefined}
            disabled={!canSend}
            focusableWhenDisabled
            className={styles['send']}
            onClick={onSend}
          >
            <Icon name="send" size="md" />
          </Pressable>
        </Tooltip>
      ) : null}
      <ComposerAction
        {...(actionRef === undefined ? {} : { ref: actionRef })}
        mode={running ? 'stop' : 'send'}
        sendLabel={sendLabel}
        stopLabel={stopLabel}
        onSend={onSend}
        onStop={onStop}
        disabled={!running && !canSend}
        {...(enterSends ? { sendShortcut: 'Enter' } : {})}
        stopShortcut="Escape"
      />
    </span>
  );
}
