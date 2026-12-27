import { useCopy } from '../../copy/index.ts';
import { Button } from '@cuckcode/ui';
import styles from './skip-link.module.css';

export interface SkipLinkProps {
  readonly onSkip: () => void;
}

/**
 * "Skip to main content": the first tab stop of every page, visible only while focused.
 *
 * A button that moves focus, not an `#anchor` link: with client-side routing a fragment link would be a
 * router navigation (a history entry, no focus move), and focus must land on the page heading regardless
 * of how the UI library renders links.
 */
export function SkipLink({ onSkip }: SkipLinkProps) {
  const t = useCopy();
  return (
    <div className={styles['skip']}>
      <Button variant="primary" size="sm" onClick={onSkip}>
        {t('shell.skipToContent')}
      </Button>
    </div>
  );
}
