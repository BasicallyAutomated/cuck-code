/**
 * BlockingScreen — a whole-window message standing in for the app: the brand mark (or a spot illustration), a
 * focused h1, a description, a detail line and up to two actions, centred on the page colour. The h1 takes focus on
 * arrival so a screen reader starts there; that focus shows no ring unless the person was on the keyboard (what had
 * focus showed its ring): on a first load or after a pointer it is quiet, a heading being no control.
 */
import { useEffect, useRef } from 'react';
import type { BlockingScreenProps } from '../types.ts';
import { BrandMark } from '../BrandMark/BrandMark.tsx';
import { Button } from '../Button/Button.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { Illustration } from '../Illustration/Illustration.tsx';
import { cx } from '../lib/cx.ts';
import { Text } from '../Text/Text.tsx';
import styles from './BlockingScreen.module.css';

/** Marks the title while its focus came without the keyboard (./BlockingScreen.module.css draws no ring then). */
const QUIET_FOCUS = 'data-quiet-focus';

/** Whether the focused element (before the screen) was reached by keyboard: it shows its focus ring. */
function keyboardFocused(element: Element | null): boolean {
  if (element === null || element === element.ownerDocument.body) return false;
  try {
    return element.matches(':focus-visible');
  } catch {
    return false;
  }
}

export function BlockingScreen({
  title,
  description,
  detail,
  children,
  illustration,
  action,
  secondaryAction,
  presentation = 'screen',
  headingLevel = 2,
  size = 'md',
}: BlockingScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = presentation === 'screen';
  // A screen replaces whatever had focus: start the reading order at its title, quietly unless on the keyboard.
  useEffect(() => {
    const title = heading.current;
    if (!screen || title === null) return;
    if (!keyboardFocused(title.ownerDocument.activeElement)) {
      title.setAttribute(QUIET_FOCUS, '');
      title.addEventListener(
        'blur',
        () => {
          title.removeAttribute(QUIET_FOCUS);
        },
        { once: true },
      );
    }
    title.focus();
  }, [screen]);
  const Root = screen ? 'main' : 'section';
  return (
    <Root
      className={cx(styles['blocking-screen'], screen ? styles['screen'] : null, styles[size])}
      data-ui="blocking-screen"
      {...(screen ? {} : { 'aria-label': title })}
    >
      <div className={styles['body']}>
        <span className={styles['visual']}>
          {illustration === undefined ? <BrandMark size="lg" decorative /> : <Illustration name={illustration} />}
        </span>
        <Heading level={screen ? 1 : headingLevel} size="2xl" tabIndex={-1} ref={heading}>
          {title}
        </Heading>
        {description === undefined ? null : (
          <Text size="md" tone="muted">
            {description}
          </Text>
        )}
        {detail === undefined ? null : (
          <Text size="sm" tone="muted">
            {detail}
          </Text>
        )}
        {children === undefined ? null : <div className={styles['extra']}>{children}</div>}
        {action === undefined && secondaryAction === undefined ? null : (
          <div className={styles['actions']}>
            {action === undefined ? null : (
              <Button variant="primary" onClick={action.onClick} loading={action.loading ?? false}>
                {action.label}
              </Button>
            )}
            {secondaryAction === undefined ? null : (
              <Button variant="secondary" onClick={secondaryAction.onClick} loading={secondaryAction.loading ?? false}>
                {secondaryAction.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </Root>
  );
}
