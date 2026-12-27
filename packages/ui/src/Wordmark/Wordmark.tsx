/**
 * Wordmark — the product's name as the brand sets it: the first word in the text ink, the second in capitals in the
 * red thread ('Cuck' + 'CODE'), in the display face at its heaviest weight. On a large appearance (`lg`: the welcome
 * screen, About) the mark stands in for the O of the second word when the brand's `wordmark.eyeO` allows it, and
 * when it does not, the mark stands before the words, so a large wordmark always carries the eye exactly once.
 * `md` is the small lockup (a header): plain letters unless the brand says `always`, with the mark before them on
 * `withMark`. Named "{appName}" unless `decorative`. Draws nothing when the host installed no wordmark.
 *
 * The eye in the O is the logo art as a mask over the word's own colour, so it follows the theme and any brand's
 * mark; it is sized to the letters' cap height.
 */
import type { CSSProperties, ReactNode } from 'react';
import { kitBrand } from '../adapters/brand.ts';
import { t } from '../adapters/strings.ts';
import { BrandMark } from '../BrandMark/BrandMark.tsx';
import type { WordmarkProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './Wordmark.module.css';

/** The second word with its first O (if any) as the eye. */
function tailWithEye(tail: string, logoUrl: string): ReactNode {
  const at = tail.search(/o/i);
  if (at < 0) return tail;
  const mask = { '--_logo': `url("${logoUrl}")` } as CSSProperties;
  return (
    <>
      {tail.slice(0, at)}
      <span className={styles['eye']} style={mask} data-part="eye-o" />
      {tail.slice(at + 1)}
    </>
  );
}

export function Wordmark({ size = 'md', withMark = false, decorative = false }: WordmarkProps) {
  const { wordmark, logoUrl } = kitBrand();
  if (wordmark === undefined) return null;
  const large = size === 'lg';
  const canEye = logoUrl !== '' && /o/i.test(wordmark.tail);
  const eyeO = canEye && (wordmark.eyeO === 'always' || (wordmark.eyeO === 'large' && large));
  const mark = large ? !eyeO : withMark;
  const a11y = decorative
    ? { 'aria-hidden': true as const }
    : { role: 'img' as const, 'aria-label': t('ui.brandMark.label') };
  return (
    <span {...a11y} className={cx(styles['wordmark'], styles[size])} data-ui="wordmark" data-eye-o={eyeO}>
      {mark ? <BrandMark size={large ? 'lg' : 'sm'} decorative /> : null}
      <span className={styles['words']}>
        <span className={styles['lead']}>{wordmark.lead}</span>
        {wordmark.tail === '' ? null : (
          <span className={styles['tail']}>{eyeO ? tailWithEye(wordmark.tail, logoUrl) : wordmark.tail}</span>
        )}
      </span>
    </span>
  );
}
