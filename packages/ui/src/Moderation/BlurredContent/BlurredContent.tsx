/**
 * BlurredContent — content behind a blur and a cover until the user shows it. While covered the content stays laid
 * out (the cover takes its size, at least a few lines) but is `inert` and `aria-hidden`, so neither focus nor a
 * screen reader reaches it; the cover's notice, help, "Show anyway" and actions are the only things there. Showing
 * moves focus to "Hide again" (the button the reveal turned into), so keyboard users stay in place.
 */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { BlurredContentProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { Text } from '../../Text/Text.tsx';
import styles from './BlurredContent.module.css';

export function BlurredContent({
  children,
  notice,
  description,
  revealLabel,
  hideLabel,
  revealed,
  onRevealedChange,
  actions = [],
}: BlurredContentProps) {
  const [own, setOwn] = useState(false);
  const shown = revealed ?? own;
  const hideRef = useRef<HTMLButtonElement>(null);
  const revealRef = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const set = (next: boolean): void => {
    moved.current = true;
    if (revealed === undefined) setOwn(next);
    onRevealedChange?.(next);
  };
  // After the user's own toggle, focus follows the control that replaced the one they pressed.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (shown ? hideRef : revealRef).current?.focus();
  }, [shown]);

  return (
    <div className={cx(styles['blurred'], shown && styles['shown'])} data-ui="blurred-content" data-shown={shown}>
      {shown ? (
        <div className={styles['bar']}>
          <Button
            ref={hideRef}
            size="sm"
            variant="ghost"
            icon="conceal"
            onClick={() => {
              set(false);
            }}
          >
            {hideLabel ?? t('ui.safety.hide')}
          </Button>
        </div>
      ) : null}
      <div className={styles['content']} {...(shown ? {} : { inert: true, 'aria-hidden': true })}>
        {children}
      </div>
      {shown ? null : (
        <div className={styles['cover']}>
          <div className={styles['card']}>
            <span className={styles['icon']}>
              <Icon name="safety" />
            </span>
            <Text weight="semibold">{notice}</Text>
            {description === undefined ? null : (
              <Text size="sm" tone="muted">
                {description}
              </Text>
            )}
            <ActionBar
              label={notice}
              actions={[
                {
                  id: 'reveal',
                  label: revealLabel ?? t('ui.safety.reveal'),
                  icon: 'reveal',
                  variant: 'secondary',
                  ref: revealRef,
                  onSelect: () => {
                    set(true);
                  },
                },
                ...actions,
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
