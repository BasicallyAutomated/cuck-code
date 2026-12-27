/**
 * CitationChip — an inline numbered marker that links to its source. The marker is the PreviewCard trigger (Base
 * UI: it opens on hover and on keyboard focus, Escape closes it) rendered as LinkBase, so the external-link policy
 * applies once and Enter opens the source through the platform. The preview (favicon, title, domain, snippet) is
 * supplementary: the marker's own name says "Source 1: <title> (opens in a new tab)", and the SourceList under the
 * reply carries the same details for touch and screen-reader users.
 */
import { PreviewCard } from '@base-ui/react/preview-card';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { CitationChipProps } from '@cuckcode/ui/internal/types.ts';
import { FloatingArrow } from '@cuckcode/ui/internal/FloatingArrow/FloatingArrow.tsx';
import { formatCount } from '@cuckcode/ui/internal/lib/count.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { popupSideOffset } from '@cuckcode/ui/internal/lib/tokens.ts';
import { LinkBase } from '@cuckcode/ui/internal/primitives/LinkBase.tsx';
import motion from '@cuckcode/ui/internal/primitives/popup-motion.module.css';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { domainOf } from '@cuckcode/ui/internal/Chat/format.ts';
import { SourceIcon } from '../SourceIcon.tsx';
import styles from './CitationChip.module.css';

/** Hover intent before the preview opens, and grace before it closes (ms): a pointer passing over stays quiet. */
const OPEN_DELAY = 400;
const CLOSE_DELAY = 200;

export function CitationChip({ index, source }: CitationChipProps) {
  const number = formatCount(index);
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger
        delay={OPEN_DELAY}
        closeDelay={CLOSE_DELAY}
        render={
          <LinkBase
            href={source.url}
            external
            data-ui="link"
            className={styles['citation-chip']}
            externalHint={
              <>
                {' '}
                <span className={hidden['visually-hidden']}>{t('ui.link.external')}</span>
              </>
            }
          />
        }
      >
        <span aria-hidden="true">{number}</span>
        <span className={hidden['visually-hidden']}>
          {t('ui.citation.label', { index: number, title: source.title })}
        </span>
      </PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner sideOffset={popupSideOffset} className={styles['positioner']}>
          <PreviewCard.Popup
            className={cx(styles['popup'], motion['scale'], motion['exit'])}
            data-ui="citation-preview"
          >
            <span className={styles['source']}>
              <SourceIcon url={source.url} src={source.iconSrc} />
              <span className={styles['domain']}>{domainOf(source.url)}</span>
            </span>
            <span className={styles['title']}>{source.title}</span>
            {source.snippet === undefined ? null : <span className={styles['snippet']}>{source.snippet}</span>}
            <PreviewCard.Arrow render={<FloatingArrow tone="raised" />} />
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
