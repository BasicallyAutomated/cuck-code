/**
 * Remote image from markdown. Never fetched on its own (privacy, tracking pixels, CSP `img-src` allows
 * only self/blob:): a fixed-aspect placeholder names the source host and offers "Load image", which goes
 * through ApiClient.fetchImage (the backend media proxy) and shows the result from a blob: URL that is
 * revoked when the image unmounts. The loaded state is remembered per block (MarkdownUiState), so a row
 * that scrolls away and back reloads it without asking again. Placeholder and image share one box size,
 * so loading never changes the row's height.
 *
 * There is no image element in the UI library contract, so the loaded image is the box's CSS background
 * (`--_image`, set through CSSOM, which CSP permits) with `role="img"` and the alt text as its name.
 *
 * Focus: the "Load image" button disappears when the image arrives. If it still had focus then, focus
 * moves to the image (a programmatic focus target, tabIndex -1) — never to the document body, so a
 * keyboard user keeps their place in the timeline. A failed load is announced (the button stays, now
 * "Try again", so focus stays on it).
 */
import { use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../copy/index.ts';
import { Button, Icon, Text, useAnnounce } from '@cuckcode/ui';
import { MarkdownImageContext, useBlockUiState } from './context.ts';
import styles from './markdown.module.css';

type ImageState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly attempt: number }
  | { readonly status: 'loaded'; readonly url: string }
  | { readonly status: 'failed'; readonly attempt: number };

/** Remembered in MarkdownUiState once the user chose to load this image. */
const LOADED = 1;

function hostOf(src: string): string {
  try {
    return new URL(src).hostname;
  } catch {
    return src;
  }
}

export interface RemoteImageProps {
  readonly src: string;
  readonly alt: string;
  /** Image index within its block (the UI-state slot). */
  readonly index: number;
}

export function RemoteImage({ src, alt, index }: RemoteImageProps) {
  const source = use(MarkdownImageContext);
  const [remembered, remember] = useBlockUiState(`image:${String(index)}`);
  const [state, setState] = useState<ImageState>(() =>
    remembered === LOADED && source ? { status: 'loading', attempt: 1 } : { status: 'idle' },
  );
  const frame = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** The button had focus when the image replaced it: the image takes it over. */
  const focusImage = useRef(false);
  const announce = useAnnounce();
  const attempt = state.status === 'loading' ? state.attempt : 0;
  const url = state.status === 'loaded' ? state.url : undefined;

  useEffect(() => {
    if (attempt === 0 || !source) return undefined;
    const controller = new AbortController();
    const fail = (): void => {
      setState({ status: 'failed', attempt });
      announce(t('markdown.image.failed'));
    };
    source.fetchImage(src, { signal: controller.signal }).then(
      (blob) => {
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith('image/')) {
          fail();
          return;
        }
        focusImage.current = button.current !== null && button.current === document.activeElement;
        setState({ status: 'loaded', url: URL.createObjectURL(blob) });
        remember?.(LOADED);
      },
      () => {
        if (!controller.signal.aborted) fail();
      },
    );
    return () => {
      controller.abort();
    };
  }, [attempt, source, src, remember, announce]);

  // The blob URL lives exactly as long as this image shows it.
  useLayoutEffect(() => {
    const node = frame.current;
    if (url === undefined || !node) return undefined;
    node.style.setProperty('--_image', `url("${url}")`);
    if (focusImage.current) {
      focusImage.current = false;
      node.focus({ preventScroll: true });
    }
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [url]);

  const label = alt.trim() === '' ? t('markdown.image.untitled') : alt;
  if (url !== undefined) {
    return <span ref={frame} role="img" aria-label={label} tabIndex={-1} className={styles['image-frame']} />;
  }
  const failed = state.status === 'failed';
  return (
    <span className={styles['image-placeholder']}>
      <Icon name="image" />
      <Text as="span" size="sm" tone="muted">
        {label}
      </Text>
      <Text as="span" size="xs" tone="subtle">
        {t('markdown.image.source', { host: hostOf(src) })}
      </Text>
      {failed ? (
        <Text as="span" size="sm" tone="danger">
          {t('markdown.image.failed')}
        </Text>
      ) : null}
      {source ? (
        <Button
          ref={button}
          variant="secondary"
          size="sm"
          icon="image"
          loading={state.status === 'loading'}
          onClick={() => {
            setState((current) => ({
              status: 'loading',
              attempt: (current.status === 'failed' || current.status === 'loading' ? current.attempt : 0) + 1,
            }));
          }}
        >
          {state.status === 'loading'
            ? t('markdown.image.loading')
            : failed
              ? t('markdown.image.retry')
              : t('markdown.image.load')}
        </Button>
      ) : null}
    </span>
  );
}
