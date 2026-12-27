/**
 * BranchNavigator — "‹ 2 / 3 ›" between a message's versions. A named group ("Versions") of two icon buttons and
 * the counter; the counter is read as "Version 2 of 3" (the visible "2 / 3" is hidden from assistive technology),
 * and the new position is announced after a step (the counter is not a live region). At either end the button is
 * `aria-disabled` but keeps focus (Pressable `focusableWhenDisabled`): stepping to the first version never drops
 * focus to the page.
 */
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { BranchNavigatorProps, IconName } from '@cuckcode/ui/internal/types.ts';
import { useAnnounce } from '@cuckcode/ui/internal/Announcer/useAnnounce.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { formatCount } from '@cuckcode/ui/internal/lib/count.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { Tooltip } from '@cuckcode/ui/internal/Tooltip/Tooltip.tsx';
import styles from './BranchNavigator.module.css';

function StepButton({
  icon,
  label,
  disabled,
  onStep,
}: {
  readonly icon: IconName;
  readonly label: ReturnType<typeof t>;
  readonly disabled: boolean;
  readonly onStep: () => void;
}) {
  return (
    <Tooltip content={label}>
      <Pressable
        appearance="ghost"
        data-ui="icon-button"
        aria-label={label}
        disabled={disabled}
        focusableWhenDisabled
        className={styles['step']}
        onClick={onStep}
      >
        <Icon name={icon} size="sm" />
      </Pressable>
    </Tooltip>
  );
}

export function BranchNavigator({ versions, onChange }: BranchNavigatorProps) {
  const announce = useAnnounce();
  const count = versions.ids.length;
  const index = Math.min(Math.max(versions.index, 0), Math.max(count - 1, 0));
  const position = (at: number) => ({ index: formatCount(at + 1), count: formatCount(count) });
  const step = (to: number): void => {
    if (to < 0 || to >= count || to === index) return;
    onChange(to);
    announce(t('ui.branchNavigator.position', position(to)));
  };
  return (
    <div
      className={styles['branch-navigator']}
      role="group"
      aria-label={t('ui.branchNavigator.label')}
      data-ui="branch-navigator"
    >
      <StepButton
        icon="chevronLeft"
        label={t('ui.branchNavigator.previous')}
        disabled={index <= 0}
        onStep={() => {
          step(index - 1);
        }}
      />
      <span className={styles['counter']}>
        <span aria-hidden="true">{t('ui.branchNavigator.counter', position(index))}</span>
        <span className={hidden['visually-hidden']}>{t('ui.branchNavigator.position', position(index))}</span>
      </span>
      <StepButton
        icon="chevronRight"
        label={t('ui.branchNavigator.next')}
        disabled={index >= count - 1}
        onStep={() => {
          step(index + 1);
        }}
      />
    </div>
  );
}
