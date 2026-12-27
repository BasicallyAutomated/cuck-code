/**
 * SourceIcon — a source's favicon, or its domain's initial on a soft tile until (or unless) the picture loads.
 * Decorative: the title beside it names the source. Internal to the chat kit (CitationChip, SourceList).
 */
import { useState } from 'react';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { initialOf } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './SourceIcon.module.css';

export function SourceIcon({ url, src }: { readonly url: string; readonly src?: string | undefined }) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = src !== undefined && failed !== src;
  return (
    <span className={styles['source-icon']} aria-hidden="true">
      <span className={styles['initial']}>{initialOf(url)}</span>
      {showPicture ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className={cx(styles['picture'], loaded === src && styles['shown'])}
          onLoad={() => {
            setLoaded(src);
          }}
          onError={() => {
            setFailed(src);
          }}
        />
      ) : null}
    </span>
  );
}
