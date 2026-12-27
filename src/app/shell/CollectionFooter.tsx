/**
 * The footer of a paged collection (./collection-paging.ts): "Load more", the failed "Load more" with Retry, or the
 * end marker, keeping focus in the footer when its control is swapped.
 */
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { CopyText } from '../../copy/index.ts';
import { Button, ErrorState, Text } from '@cuckcode/ui';
import type { CollectionFooterState } from './collection-paging.ts';
import styles from './collection.module.css';
import { isFocusLost } from './focus.ts';

export interface CollectionFooterProps {
  readonly paging: CollectionFooterState;
  readonly loadMoreLabel: CopyText;
  /** Names the failed "Load more" (above the compact ErrorState). */
  readonly errorTitle: CopyText;
  readonly endLabel: CopyText;
}

type FooterMode = 'error' | 'more' | 'end';

export function CollectionFooter({ paging, loadMoreLabel, errorTitle, endLabel }: CollectionFooterProps) {
  const { hasNextPage, loading, error, onLoadMore } = paging;
  const mode: FooterMode = error !== null ? 'error' : hasNextPage ? 'more' : 'end';
  const errorTitleId = useId();
  const container = useRef<HTMLDivElement>(null);
  /** Focus was last inside the footer (removing the focused control fires no reliable blur). */
  const hadFocus = useRef(false);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const onFocusIn = (): void => {
      hadFocus.current = true;
    };
    const onFocusOut = (event: FocusEvent): void => {
      // A null target means focus went nowhere (e.g. the control was removed): keep the memory.
      if (event.relatedTarget instanceof Node) hadFocus.current = element.contains(event.relatedTarget);
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('focusout', onFocusOut);
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  // The control under the user's focus is replaced when the mode changes (and may drop focus while it is
  // busy): put focus on whatever control the footer shows now.
  useLayoutEffect(() => {
    const element = container.current;
    if (!element || !hadFocus.current || !isFocusLost()) return;
    element.querySelector<HTMLElement>('button, [tabindex="-1"]')?.focus();
  }, [mode, loading]);

  return (
    <div ref={container} className={styles['footer']}>
      {mode === 'error' && error !== null ? (
        // The compact ErrorState (icon, code message, Retry) has no title, so the title sits above it and names
        // the group: focus landing on Retry announces what failed, not just why.
        <div role="group" aria-labelledby={errorTitleId} className={styles['load-more-error']}>
          <Text id={errorTitleId} size="sm" weight="semibold">
            {errorTitle}
          </Text>
          <ErrorState compact error={error} onRetry={onLoadMore} />
        </div>
      ) : mode === 'more' ? (
        <Button variant="secondary" loading={loading} onClick={onLoadMore}>
          {loadMoreLabel}
        </Button>
      ) : (
        // A programmatic focus target (focus lands here after the last "Load more"): `data-focus-target` gives
        // it the brand focus ring (styles/base.css), never the browser's default outline.
        <div tabIndex={-1} data-focus-target className={styles['end']}>
          <Text size="sm" tone="muted">
            {endLabel}
          </Text>
        </div>
      )}
    </div>
  );
}
