/**
 * The image node views' pictures: each image node's span (./image-views.ts) gets its picture through a React
 * portal, drawn with the library's own parts (Button, Icon, Spinner).
 *
 * An image is never loaded by its URL (CSP `img-src 'self' data: blob:`, and no tracking pixel loads on its own):
 * `images.load` fetches it (the media proxy) and it shows from a `blob:` URL, revoked when the view goes. Images the
 * person uploaded here, and those `images.autoLoad` accepts, load at once; others show their alt text and a "Load
 * image" button, like images in messages.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../adapters/strings.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import type { ImageViewStore } from './image-views.ts';
import styles from './RichTextEditor.module.css';

export interface ImagePortalsProps {
  readonly store: ImageViewStore;
  readonly load: ((src: string, signal: AbortSignal) => Promise<Blob>) | undefined;
  /** True for an image that loads without asking. */
  readonly autoLoad: (src: string) => boolean;
}

/** Draws every image view into its node's span. */
export function ImagePortals({ store, load, autoLoad }: ImagePortalsProps) {
  const entries = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return (
    <>
      {entries.map((entry) =>
        createPortal(
          <ImageView src={entry.src} alt={entry.alt} load={load} auto={autoLoad(entry.src)} />,
          entry.dom,
          String(entry.key),
        ),
      )}
    </>
  );
}

type ImageState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly attempt: number }
  | { readonly status: 'loaded'; readonly url: string }
  | { readonly status: 'failed'; readonly attempt: number };

function ImageView({
  src,
  alt,
  load,
  auto,
}: {
  readonly src: string;
  readonly alt: string;
  readonly load: ImagePortalsProps['load'];
  readonly auto: boolean;
}) {
  const announce = useAnnounce();
  const [state, setState] = useState<ImageState>(() =>
    auto && load !== undefined ? { status: 'loading', attempt: 1 } : { status: 'idle' },
  );
  const attempt = state.status === 'loading' ? state.attempt : 0;
  const url = state.status === 'loaded' ? state.url : undefined;

  useEffect(() => {
    if (attempt === 0 || load === undefined) return undefined;
    const controller = new AbortController();
    load(src, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith('image/')) {
          setState({ status: 'failed', attempt });
          return;
        }
        setState({ status: 'loaded', url: URL.createObjectURL(blob) });
      },
      () => {
        if (controller.signal.aborted) return;
        setState({ status: 'failed', attempt });
        announce(t('ui.richText.image.failed'));
      },
    );
    return () => {
      controller.abort();
    };
  }, [attempt, src, load, announce]);

  useEffect(
    () => () => {
      if (url !== undefined) URL.revokeObjectURL(url);
    },
    [url],
  );

  const name = alt === '' ? t('ui.richText.image.unnamed') : t('ui.richText.image.named', { alt });
  if (url !== undefined) return <img className={styles['image-picture']} src={url} alt={alt} />;
  return (
    <span className={styles['image-placeholder']}>
      <Icon name="image" />
      <span className={styles['image-alt']}>{name}</span>
      {state.status === 'loading' ? <Spinner size="sm" label={t('ui.richText.image.loading')} /> : null}
      {load !== undefined && (state.status === 'idle' || state.status === 'failed') ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setState({ status: 'loading', attempt: (state.status === 'failed' ? state.attempt : 0) + 1 });
          }}
        >
          {state.status === 'failed' ? t('ui.richText.image.retry') : t('ui.richText.image.load')}
        </Button>
      ) : null}
    </span>
  );
}
