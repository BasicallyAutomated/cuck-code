/**
 * LegalLinks — the small print's links in one quiet line (props and when to use it: ../../types.ts): a `nav` named
 * by `label` holding a list; each item is a Link (a page) or, for an action, a button that looks like the links
 * (Pressable with the link visuals), so "Privacy choices" opens its dialog without leaving the page. The dots
 * between items are decorative.
 */
import type { LegalLinksProps } from '../../types.ts';
import { Link } from '../../Link/Link.tsx';
import { cx } from '../../lib/cx.ts';
import linkStyles from '../../primitives/link-base.module.css';
import { Pressable } from '../../primitives/Pressable.tsx';
import styles from './LegalLinks.module.css';

export function LegalLinks({ label, links, align = 'start' }: LegalLinksProps) {
  return (
    <nav aria-label={label} className={cx(styles['legal-links'], styles[align])} data-ui="legal-links">
      <ul className={styles['list']}>
        {links.map((link) => (
          <li key={link.id} className={styles['item']}>
            {link.to === undefined ? (
              <Pressable
                aria-haspopup="dialog"
                className={cx(linkStyles['link'], styles['action'])}
                onClick={link.onSelect}
              >
                {link.label}
              </Pressable>
            ) : (
              <Link to={link.to}>{link.label}</Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
