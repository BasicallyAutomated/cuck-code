/**
 * FeedbackButtons — thumbs up / thumbs down on a reply. Base UI ToggleGroup gives the group its name and roving
 * arrow-key focus (one tab stop); each thumb is a Toggle rendered as a Pressable (`aria-pressed`, the ghost
 * palette's pressed look) with a tooltip naming it. Pressing the pressed thumb clears the rating.
 *
 * After a thumbs-down, with `onReasonChange`, a "Tell us why" button opens a Base UI Menu of reasons as a radio
 * group (`menuitemradio`, `aria-checked`): one reason at a time, the chosen one ticked and named on the button.
 * The menu shares the library Menu's popup and item styles.
 */
import { Menu as BaseMenu } from '@base-ui/react/menu';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import type { FeedbackButtonsProps, FeedbackReason, FeedbackValue, IconName } from '@cuckcode/ui/internal/types.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { popupSideOffset } from '@cuckcode/ui/internal/lib/tokens.ts';
import menu from '@cuckcode/ui/internal/Menu/Menu.module.css';
import motion from '@cuckcode/ui/internal/primitives/popup-motion.module.css';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { Tooltip } from '@cuckcode/ui/internal/Tooltip/Tooltip.tsx';
import styles from './FeedbackButtons.module.css';

/** The reasons offered when the caller passes none. */
function defaultFeedbackReasons(): readonly FeedbackReason[] {
  return (['inaccurate', 'unhelpful', 'unsafe', 'other'] as const).map((id) => ({
    id,
    label: t(`ui.feedback.reasons.${id}`),
  }));
}

const THUMBS: readonly { readonly value: FeedbackValue; readonly icon: IconName }[] = [
  { value: 'up', icon: 'thumbsUp' },
  { value: 'down', icon: 'thumbsDown' },
];

function ReasonMenu({
  reasons,
  reason,
  onReasonChange,
}: {
  readonly reasons: readonly FeedbackReason[];
  readonly reason: string | null;
  readonly onReasonChange: (id: string) => void;
}) {
  const chosen = reasons.find((candidate) => candidate.id === reason);
  const label: CopyText =
    chosen === undefined ? t('ui.feedback.reason') : t('ui.feedback.reasonChosen', { reason: chosen.label });
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger
        render={
          <Button variant="ghost" size="sm" icon="chevronDown" iconPosition="end">
            {label}
          </Button>
        }
      />
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={popupSideOffset} className={menu['positioner']}>
          <BaseMenu.Popup
            className={cx(menu['popup'], motion['scale'], motion['exit'])}
            data-ui="menu"
            aria-label={t('ui.feedback.reason')}
          >
            <BaseMenu.RadioGroup
              value={reason}
              onValueChange={(next: unknown) => {
                if (typeof next === 'string') onReasonChange(next);
              }}
            >
              {reasons.map((item) => (
                <BaseMenu.RadioItem
                  key={item.id}
                  value={item.id}
                  label={item.label}
                  nativeButton
                  render={<Pressable appearance="item" inset data-ui="menu-item" className={menu['item']} />}
                >
                  <span className={menu['item-icon']}>
                    <BaseMenu.RadioItemIndicator className={styles['indicator']}>
                      <Icon name="check" size="sm" />
                    </BaseMenu.RadioItemIndicator>
                  </span>
                  <span className={menu['item-label']}>{item.label}</span>
                </BaseMenu.RadioItem>
              ))}
            </BaseMenu.RadioGroup>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function FeedbackButtons({ value, onChange, reasons, reason = null, onReasonChange }: FeedbackButtonsProps) {
  return (
    <div className={styles['feedback-buttons']} data-ui="feedback-buttons">
      <ToggleGroup
        aria-label={t('ui.feedback.label')}
        value={value === null ? [] : [value]}
        onValueChange={(next) => {
          const picked = next.find((candidate) => candidate !== value);
          onChange(picked === 'up' || picked === 'down' ? picked : null);
        }}
        className={styles['group']}
      >
        {THUMBS.map((thumb) => {
          const label = t(`ui.feedback.${thumb.value}`);
          return (
            <Tooltip key={thumb.value} content={label}>
              <Toggle
                value={thumb.value}
                aria-label={label}
                render={<Pressable appearance="ghost" data-ui="icon-button" className={styles['thumb']} />}
              >
                <Icon name={thumb.icon} size="sm" />
              </Toggle>
            </Tooltip>
          );
        })}
      </ToggleGroup>
      {value === 'down' && onReasonChange !== undefined ? (
        <ReasonMenu reasons={reasons ?? defaultFeedbackReasons()} reason={reason} onReasonChange={onReasonChange} />
      ) : null}
    </div>
  );
}
