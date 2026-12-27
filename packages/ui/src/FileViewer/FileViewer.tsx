/**
 * FileViewer — a file that is not text, drawn by what it is (the props' JSDoc in ../types.ts says when to use it). The
 * viewer is chosen from the name by ./kinds.ts. Pictures, video and audio load their bytes here and play from a
 * same-origin blob: URL (`img-src` and `media-src` allow it; nothing is fetched by URL); models and textures go to
 * ModelViewer and TextureViewer, which load three.js on demand and nothing else. A PDF and every other file get a
 * message with Download and "Open as text anyway" (a PDF viewer would be a frame, which the CSP keeps closed).
 *
 * Every wait and failure has a state: a skeleton while loading, words and Try again when it failed, a plain notice
 * when the file is too large to hold in the browser or this device cannot play it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { t } from '../adapters/strings.ts';
import { Button } from '../Button/Button.tsx';
import { EmptyState } from '../EmptyState/EmptyState.tsx';
import { Inline } from '../Inline/Inline.tsx';
import { SegmentedControl } from '../SegmentedControl/SegmentedControl.tsx';
import { Skeleton } from '../Skeleton/Skeleton.tsx';
import { ModelViewer } from '../ThreeD/ModelViewer/ModelViewer.tsx';
import { TextureViewer } from '../ThreeD/TextureViewer/TextureViewer.tsx';
import { formatBytes } from '../ThreeD/lib/format.ts';
import type { FileViewerProps } from '../types.ts';
import { directoryOf, resolveBeside, viewerFor } from './kinds.ts';
import styles from './FileViewer.module.css';

/** The most a browser tab is asked to hold at once (the server's own limit for a file's bytes). */
export const FILE_VIEWER_MAX_BYTES = 256_000_000;
/** Models are held parsed in memory too, so they are held to a tighter limit than the bytes. */
const MODEL_MAX_BYTES = 100_000_000;

type Loaded =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'tooLarge' }
  | { readonly status: 'ready'; readonly url: string };

type NoticeKind = 'failed' | 'tooLarge' | 'cannotPlay' | 'pdf' | 'other';

/** The file's bytes as a typed blob: URL, revoked when the file changes or the viewer goes. */
function useBlobUrl(
  load: FileViewerProps['load'],
  key: string,
  type: string,
  enabled: boolean,
  attempt: number,
): Loaded {
  const [result, setResult] = useState<{ readonly key: string; readonly state: Loaded } | null>(null);
  const requestKey = `${key}\n${String(attempt)}`;
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    let url: string | null = null;
    load(controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type }));
        setResult({ key: requestKey, state: { status: 'ready', url } });
      },
      () => {
        if (!controller.signal.aborted) setResult({ key: requestKey, state: { status: 'failed' } });
      },
    );
    return () => {
      controller.abort();
      if (url !== null) URL.revokeObjectURL(url);
    };
    // `load` is a new function on every render of its owner; the file's identity is the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [requestKey, type, enabled]);
  if (!enabled) return { status: 'tooLarge' };
  return result?.key === requestKey ? result.state : { status: 'loading' };
}

function Notice({
  kind,
  actions,
  limit,
}: {
  readonly kind: NoticeKind;
  readonly actions?: ReactNode;
  readonly limit?: number;
}) {
  return (
    <div className={styles['notice']} data-ui="file-viewer-notice" data-kind={kind}>
      <EmptyState
        icon={kind === 'failed' ? 'error' : 'file'}
        title={t(`ui.fileViewer.${kind}.title`)}
        description={
          kind === 'tooLarge'
            ? t('ui.fileViewer.tooLarge.description', { limit: formatBytes(limit ?? FILE_VIEWER_MAX_BYTES) })
            : t(`ui.fileViewer.${kind}.description`)
        }
        {...(actions === undefined ? {} : { action: actions })}
      />
    </div>
  );
}

export function FileViewer(props: FileViewerProps) {
  const { name, size, load, loadRelated, onDownload, onOpenAsText, maxBytes = FILE_VIEWER_MAX_BYTES } = props;
  const choice = useMemo(() => viewerFor(name), [name]);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<'idle' | 'busy' | 'failed'>('idle');
  const heavy = choice.kind === 'model' || choice.kind === 'texture';
  const limit = heavy ? Math.min(maxBytes, MODEL_MAX_BYTES) : maxBytes;
  const tooLarge = size > limit;
  const mediaType = choice.kind === 'image' || choice.kind === 'video' || choice.kind === 'audio' ? choice.type : '';
  const loaded = useBlobUrl(load, `${name}\n${String(size)}`, mediaType, mediaType !== '' && !tooLarge, attempt);
  const [dimensions, setDimensions] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [cannotPlay, setCannotPlay] = useState(false);
  const folder = directoryOf(name);
  // A new file starts fresh: its own size, zoom and playability.
  const [seen, setSeen] = useState(name);
  if (seen !== name) {
    setSeen(name);
    setDimensions(null);
    setZoom('fit');
    setCannotPlay(false);
    setSaving('idle');
  }

  const save = (): void => {
    if (onDownload === undefined) return;
    setSaving('busy');
    load(new AbortController().signal).then(
      (blob) => {
        setSaving('idle');
        onDownload(blob);
      },
      () => {
        setSaving('failed');
      },
    );
  };
  const actions = (
    <Inline gap="2" wrap>
      {onDownload === undefined ? null : (
        <Button variant="secondary" icon="download" loading={saving === 'busy'} onClick={save}>
          {t('ui.fileViewer.download')}
        </Button>
      )}
      {onOpenAsText === undefined ? null : (
        <Button variant="ghost" onClick={onOpenAsText}>
          {t('ui.fileViewer.openAsText')}
        </Button>
      )}
    </Inline>
  );
  const asText = onDownload === undefined && onOpenAsText === undefined ? undefined : actions;

  if (choice.kind === 'pdf' || choice.kind === 'other') {
    return <Notice kind={saving === 'failed' ? 'failed' : choice.kind === 'pdf' ? 'pdf' : 'other'} actions={asText} />;
  }

  if (choice.kind === 'model') {
    if (tooLarge) return <Notice kind="tooLarge" actions={asText} limit={limit} />;
    return (
      <div className={styles['viewer']} data-ui="file-viewer" data-kind="model">
        <ModelViewer
          label={t('ui.fileViewer.modelLabel', { name })}
          size="fill"
          limits={{ maxBytes: limit }}
          source={{
            key: `${name}\n${String(size)}`,
            load,
            format: choice.format,
            ...(loadRelated === undefined
              ? {}
              : {
                  loadRelated: (path, signal) => {
                    const target = resolveBeside(folder, path);
                    return target === null ? Promise.resolve(null) : loadRelated(target, signal).catch(() => null);
                  },
                }),
          }}
        />
      </div>
    );
  }

  if (choice.kind === 'texture') {
    if (tooLarge) return <Notice kind="tooLarge" actions={asText} limit={limit} />;
    return (
      <div className={styles['viewer']} data-ui="file-viewer" data-kind="texture">
        <TextureViewer
          label={t('ui.fileViewer.textureLabel', { name })}
          size="fill"
          format={choice.format}
          source={{ key: `${name}\n${String(size)}`, load }}
        />
      </div>
    );
  }

  if (loaded.status === 'loading') {
    return (
      <div className={styles['viewer']} data-ui="file-viewer" data-kind={choice.kind} aria-busy="true">
        <div className={styles['stage']} role="status" aria-label={t('ui.fileViewer.loading')}>
          <Skeleton shape="block" />
        </div>
      </div>
    );
  }
  if (loaded.status === 'tooLarge') return <Notice kind="tooLarge" actions={asText} limit={limit} />;
  if (loaded.status === 'failed') {
    return (
      <Notice
        kind="failed"
        actions={
          <Button
            variant="secondary"
            icon="regenerate"
            onClick={() => {
              setAttempt((count) => count + 1);
            }}
          >
            {t('ui.fileViewer.retry')}
          </Button>
        }
      />
    );
  }
  if (cannotPlay) return <Notice kind="cannotPlay" actions={asText} />;

  if (choice.kind === 'video') {
    return (
      <div className={styles['viewer']} data-ui="file-viewer" data-kind="video">
        <div className={styles['stage']}>
          <video
            className={styles['video']}
            src={loaded.url}
            controls
            playsInline
            preload="metadata"
            aria-label={t('ui.fileViewer.videoLabel', { name })}
            onError={() => {
              setCannotPlay(true);
            }}
          >
            <track kind="captions" />
          </video>
        </div>
      </div>
    );
  }
  if (choice.kind === 'audio') {
    return (
      <div className={styles['viewer']} data-ui="file-viewer" data-kind="audio">
        <div className={styles['stage']}>
          <audio
            className={styles['audio']}
            src={loaded.url}
            controls
            preload="metadata"
            aria-label={t('ui.fileViewer.audioLabel', { name })}
            onError={() => {
              setCannotPlay(true);
            }}
          >
            <track kind="captions" />
          </audio>
        </div>
      </div>
    );
  }

  return (
    <div className={styles['viewer']} data-ui="file-viewer" data-kind="image">
      <div className={styles['bar']}>
        <SegmentedControl
          label={t('ui.fileViewer.zoom.label')}
          value={zoom}
          options={[
            { value: 'fit', label: t('ui.fileViewer.zoom.fit') },
            { value: 'actual', label: t('ui.fileViewer.zoom.actual') },
          ]}
          onChange={setZoom}
        />
        <span className={styles['figures']}>
          {dimensions === null
            ? formatBytes(size)
            : t('ui.fileViewer.figures', {
                width: String(dimensions.width),
                height: String(dimensions.height),
                size: formatBytes(size),
              })}
        </span>
      </div>
      <div className={styles['stage']} data-zoom={zoom} data-sunken="">
        <img
          className={styles['image']}
          src={loaded.url}
          alt={t('ui.fileViewer.imageLabel', { name })}
          decoding="async"
          onLoad={(event) => {
            setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
          }}
          onError={() => {
            setCannotPlay(true);
          }}
        />
      </div>
    </div>
  );
}
