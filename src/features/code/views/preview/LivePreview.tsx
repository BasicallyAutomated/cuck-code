/**
 * The live preview (an editor tab, 2026-11-26): the project's own files served on the preview origin
 * (`openFilesPreview` → `/pf/<project>/c/<cap>/`), framed here at a chosen device size (the library's PageFrame).
 *
 * Live, as soon as a change exists: every file the agent or the person writes (`code.files.changed`) is sent into the
 * page, which swaps a stylesheet in place or reloads keeping its scroll; a stylesheet open in the editor streams its
 * UNSAVED text into the page as it is typed. Right-click an element in the page (or turn on Pick) and "Reference in
 * chat" puts it over the composer, to go with the next message (../../state/preview-refs.ts).
 *
 * The page is someone's code: it runs sandboxed at an opaque origin (the frame's `sandbox`, and the server's CSP).
 * Only messages from THIS frame are read, and a reference only through `parseReference`.
 *
 * Inside AutoHUB (the hub build) the same page is framed through the hub's preview door (./preview-url.ts), under the
 * hub's sandbox policy; the capability is asked again before the earlier of its end and the door's.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, ErrorState, IconButton, NumberField, PageFrame, Select, Skeleton, Text, useToast } from '@cuckcode/ui';
import { parseReference, previewRefs } from '../../state/preview-refs.ts';
import { useWorkspace } from '../../state/workspace.ts';
import styles from './live-preview.module.css';
import { HubPreviewUnavailable, previewTarget } from './preview-url.ts';

type DeviceId = 'responsive' | 'desktop' | 'laptop' | 'tablet' | 'phone' | 'phoneSmall' | 'custom';

/** The preset sizes, in CSS pixels (portrait for the phones and tablet). */
const DEVICES: Readonly<
  Record<Exclude<DeviceId, 'responsive' | 'custom'>, { readonly w: number; readonly h: number }>
> = {
  desktop: { w: 1440, h: 900 },
  laptop: { w: 1280, h: 800 },
  tablet: { w: 820, h: 1180 },
  phone: { w: 390, h: 844 },
  phoneSmall: { w: 360, h: 740 },
};
const DEVICE_IDS: readonly DeviceId[] = ['responsive', 'desktop', 'laptop', 'tablet', 'phone', 'phoneSmall', 'custom'];
/** A capability lasts two hours: a fresh one well before (the page reloads once, keeping its place). */
const RENEW_MS = 90 * 60_000;
/** Asked again this long before the earliest end (a hub door lasts an hour), and never sooner than a minute. */
const RENEW_BEFORE_MS = 5 * 60_000;
const RENEW_MIN_MS = 60_000;
/** Unsaved stylesheet text goes into the page this long after the last keystroke. */
const CSS_TYPING_MS = 150;
const SIZE_MIN = 200;
const SIZE_MAX = 4000;
const PAGE_PATH_MAX = 500;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function LivePreview({ path }: { readonly path: string }) {
  const t = useCopy();
  const toast = useToast();
  const { api, platform } = useServices();
  const { project, backend, documents, editor } = useWorkspace();
  const frame = useRef<HTMLIFrameElement>(null);
  const [base, setBase] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  // Where the page is now (it may navigate); back to the tab's page whenever the tab moves to another.
  const [location, setLocation] = useState<{ readonly for: string; readonly at: string }>({ for: path, at: path });
  const where = location.for === path ? location.at : path;
  const [device, setDevice] = useState<DeviceId>('responsive');
  const [custom, setCustom] = useState<{ readonly w: number; readonly h: number }>({ w: 1024, h: 768 });
  const [rotated, setRotated] = useState(false);
  const [fit, setFit] = useState(true);
  const [scale, setScale] = useState(1);
  const [picking, setPicking] = useState(false);

  // The capability: asked now, and again before it (or the hub's door) ends.
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const open = (): void => {
      api
        .openFilesPreview(project.id, { signal: controller.signal })
        .then((opened) => previewTarget(platform, opened))
        .then((target) => {
          if (controller.signal.aborted) return;
          setFailure(null);
          setBase(target.url);
          const left = Number.isFinite(target.expiresAt) ? target.expiresAt - Date.now() - RENEW_BEFORE_MS : RENEW_MS;
          timer = setTimeout(open, Math.max(RENEW_MIN_MS, Math.min(RENEW_MS, left)));
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setFailure(error);
        });
    };
    open();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, platform, project.id, attempt]);

  // The page asked for (a new page in the same tab starts there).
  const src = useMemo(() => (base === null ? null : `${base}${path.replace(/^\/+/, '')}`), [base, path]);

  const post = useCallback((message: Record<string, unknown>): void => {
    frame.current?.contentWindow?.postMessage({ target: 'cuck-preview', ...message }, '*');
  }, []);

  // What the page says: where it is, a reference, pick mode ended.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.source === null || event.source !== frame.current?.contentWindow) return;
      const data: unknown = event.data;
      if (!isRecord(data) || data['source'] !== 'cuck-preview') return;
      if (data['type'] === 'location') {
        const at = data['path'];
        if (typeof at === 'string') setLocation({ for: path, at: at.slice(0, PAGE_PATH_MAX) });
      } else if (data['type'] === 'reference') {
        const reference = parseReference(data['reference'], crypto.randomUUID());
        if (reference === null) return;
        previewRefs.add(project.id, reference);
        toast.show({ tone: 'success', title: t('code.livePreview.referenced', { selector: reference.selector }) });
      } else if (data['type'] === 'pick') {
        setPicking(data['on'] === true);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [path, project.id, toast, t]);

  // Saved changes (the agent's writes, the person's saves, a command's output): into the page at once.
  useEffect(
    () =>
      backend.onFilesChanged((paths) => {
        post({ type: 'changed', paths: [...paths] });
      }),
    [backend, post],
  );

  // Unsaved stylesheet text, as it is typed.
  const cssPaths = useMemo(
    () =>
      editor.entries
        .filter((entry) => entry.kind === 'file' && /\.css$/i.test(entry.path))
        .map((entry) => entry.path)
        .join('\n'),
    [editor.entries],
  );
  useEffect(() => {
    if (cssPaths === '') return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const stops = cssPaths.split('\n').map((cssPath) =>
      documents.subscribe(cssPath, () => {
        clearTimeout(timers.get(cssPath));
        timers.set(
          cssPath,
          setTimeout(() => {
            const doc = documents.get(cssPath);
            if (doc?.status === 'ready' && doc.value !== doc.saved)
              post({ type: 'css', path: cssPath, text: doc.value });
          }, CSS_TYPING_MS),
        );
      }),
    );
    return () => {
      for (const stop of stops) stop();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [cssPaths, documents, post]);

  const togglePick = (): void => {
    const next = !picking;
    setPicking(next);
    post({ type: 'pick', on: next });
  };

  if (failure !== null) {
    const hub = failure instanceof HubPreviewUnavailable;
    return (
      <div className={styles['center']}>
        <ErrorState
          compact
          error={
            hub
              ? { code: 'unavailable', message: failure.reason, retryable: true, requestId: '' }
              : toApiErrorBody(failure)
          }
          title={t(hub ? 'code.livePreview.hubUnavailable' : 'code.livePreview.loadError')}
          onRetry={() => {
            setFailure(null);
            setAttempt((n) => n + 1);
          }}
        />
      </div>
    );
  }

  const preset = device === 'responsive' ? null : device === 'custom' ? custom : DEVICES[device];
  const size =
    preset === null ? null : rotated ? { width: preset.h, height: preset.w } : { width: preset.w, height: preset.h };

  return (
    <div className={styles['root']}>
      <div className={styles['bar']}>
        <Select<DeviceId>
          label={t('code.livePreview.device')}
          hideLabel
          value={device}
          options={DEVICE_IDS.map((id) => ({ value: id, label: t(`code.livePreview.devices.${id}`) }))}
          onChange={setDevice}
        />
        {device === 'custom' ? (
          <>
            <div className={styles['size']}>
              <NumberField
                label={t('code.livePreview.width')}
                hideLabel
                value={custom.w}
                min={SIZE_MIN}
                max={SIZE_MAX}
                onChange={(value) => {
                  if (value !== null) setCustom((current) => ({ ...current, w: value }));
                }}
              />
            </div>
            <div className={styles['size']}>
              <NumberField
                label={t('code.livePreview.height')}
                hideLabel
                value={custom.h}
                min={SIZE_MIN}
                max={SIZE_MAX}
                onChange={(value) => {
                  if (value !== null) setCustom((current) => ({ ...current, h: value }));
                }}
              />
            </div>
          </>
        ) : null}
        {size === null ? null : (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setRotated((value) => !value);
              }}
            >
              {t('code.livePreview.rotate')}
            </Button>
            <IconButton
              size="sm"
              variant="ghost"
              icon={fit ? 'zoomIn' : 'zoomOut'}
              label={t(fit ? 'code.livePreview.zoomActual' : 'code.livePreview.zoomFit')}
              onClick={() => {
                setFit((value) => !value);
              }}
            />
            <Text size="xs" tone="subtle">
              {t('code.livePreview.size', {
                width: String(size.width),
                height: String(size.height),
                percent: String(Math.round(scale * 100)),
              })}
            </Text>
          </>
        )}
        <span className={styles['where']} title={where}>
          <Text size="xs" tone="subtle" mono truncate>
            {`/${where.replace(/^\/+/, '')}`}
          </Text>
        </span>
        <IconButton
          size="sm"
          variant="ghost"
          icon="mention"
          pressed={picking}
          label={t('code.livePreview.pick')}
          onClick={togglePick}
        />
        <IconButton
          size="sm"
          variant="ghost"
          icon="regenerate"
          label={t('code.livePreview.reload')}
          onClick={() => {
            post({ type: 'reload' });
          }}
        />
        <IconButton
          size="sm"
          variant="ghost"
          icon="externalLink"
          label={t('code.livePreview.openExternal')}
          disabled={base === null}
          onClick={() => {
            if (base !== null) void platform.openExternal(`${base}${where.replace(/^\/+/, '')}`);
          }}
        />
      </div>
      <div className={styles['stage']}>
        {src === null ? (
          <div className={styles['center']} aria-busy="true">
            <Skeleton lines={6} />
          </div>
        ) : (
          <PageFrame
            key={src}
            ref={frame}
            src={src}
            title={t('code.livePreview.frameTitle', { path: where })}
            size={size}
            fit={fit}
            onScale={setScale}
          />
        )}
      </div>
    </div>
  );
}
