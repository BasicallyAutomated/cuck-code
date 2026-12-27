/**
 * SourceList — a reply's sources, ONCE, at the end of the message (A2.40, UI-SPEC § 7): a one-line strip that is the
 * toggle ("3 sources" with up to three favicons, Base UI Collapsible: `aria-expanded`/`aria-controls`), and behind
 * it the numbered list. Each row: the number matching the reply's CitationChips, the favicon or the domain's
 * initial, the title as an external Link (the platform's link policy, "opens in a new tab") and the domain. The
 * list stays in the document while collapsed (hidden), so the reply's text still holds its sources. The inline
 * CitationChips are how a reader reaches one source without opening the list.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { SourceListProps } from '@cuckcode/ui/internal/types.ts';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/lib/count.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Link } from '@cuckcode/ui/internal/Link/Link.tsx';
import { domainOf } from '@cuckcode/ui/internal/Chat/format.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { SourceIcon } from '../SourceIcon.tsx';
import styles from './SourceList.module.css';

/** Favicons in the collapsed strip. */
const STRIP_ICONS = 3;

export function SourceList({ sources, label = t('ui.sourceList.label'), defaultOpen = false }: SourceListProps) {
  const count = t(`ui.sourceList.count.${pluralForm(sources.length)}`, { count: formatCount(sources.length) });
  return (
    <Collapsible.Root className={styles['source-list']} data-ui="source-list" defaultOpen={defaultOpen}>
      <Collapsible.Trigger
        nativeButton
        render={<Pressable appearance="bare" data-ui="disclosure" className={styles['toggle']} />}
      >
        <span className={styles['icons']} aria-hidden="true">
          {sources.slice(0, STRIP_ICONS).map((source) => (
            <SourceIcon key={source.id} url={source.url} src={source.iconSrc} />
          ))}
        </span>
        <span className={styles['count']}>{count}</span>
        <span className={styles['chevron']} aria-hidden="true">
          <Icon name="disclosure" size="sm" />
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel keepMounted className={styles['panel']}>
        <ol className={styles['list']} aria-label={label}>
          {sources.map((source, index) => (
            <li key={source.id} className={styles['item']}>
              <span className={styles['number']} aria-hidden="true">
                {formatCount(index + 1)}
              </span>
              <SourceIcon url={source.url} src={source.iconSrc} />
              <span className={styles['text']}>
                <span className={styles['title']}>
                  <Link to={source.url} external>
                    {source.title}
                  </Link>
                </span>
                <span className={styles['domain']}>{domainOf(source.url)}</span>
              </span>
            </li>
          ))}
        </ol>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
