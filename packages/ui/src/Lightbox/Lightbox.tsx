/**
 * Lightbox — a full-window image viewer: a modal Base UI Dialog (focus trapped, Escape closes, focus returns to
 * the opener) named by `label`, with a top bar (position, zoom controls, Close), the picture (ZoomStage) between
 * Previous and Next, and the caption below. Keyboard, on the dialog:
 *  - Left/Right: previous/next picture (mirrored in right-to-left text; the sequence wraps around); once
 *    zoomed in, the four arrows pan the picture instead;
 *  - `+`/`=` zoom in, `-` zoom out, `0` fits the picture again.
 * Pointer: wheel zoom, pinch, drag to pan, double click to toggle 2×. The position ("2 of 5") is a polite
 * status, so moving through the pictures is heard. Every picture opens fitted; nothing here fetches (pass
 * resolved URLs).
 */
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText, IconName, LightboxProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { Tooltip } from '../Tooltip/Tooltip.tsx';
import { cx } from '../lib/cx.ts';
import { formatCount } from '../lib/count.ts';
import motion from '../primitives/popup-motion.module.css';
import { Pressable } from '../primitives/Pressable.tsx';
import { ZoomStage } from '../primitives/ZoomStage.tsx';
import { constrain, FIT, MAX_ZOOM, MIN_ZOOM, type ZoomView } from '../primitives/zoom.ts';
import styles from './Lightbox.module.css';

const ZOOM_STEP = 1.5;
/** Arrow-key pan per press, as a share of the stage. */
const PAN_SHARE = 0.1;

/** An icon button that stays focusable when it becomes unavailable (zooming to a limit keeps focus on it). */
function Control({
  icon,
  label,
  disabled = false,
  onClick,
}: {
  readonly icon: IconName;
  readonly label: CopyText;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Tooltip content={label} side="bottom">
      <Pressable
        appearance="ghost"
        data-ui="icon-button"
        aria-label={label}
        disabled={disabled}
        focusableWhenDisabled
        className={styles['control']}
        onClick={onClick}
      >
        <Icon name={icon} size="md" />
      </Pressable>
    </Tooltip>
  );
}

export function Lightbox({ open, onOpenChange, images, index, onIndexChange, label }: LightboxProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // The view belongs to one picture: a new picture (or a new opening) starts fitted.
  const [view, setView] = useState<{ readonly key: string; readonly view: ZoomView }>({ key: '', view: FIT });
  const count = images.length;
  const current = count === 0 ? undefined : images[Math.min(Math.max(index, 0), count - 1)];
  const key = `${String(open)}:${current?.id ?? ''}`;
  const zoomView = view.key === key ? view.view : FIT;

  const setZoomView = (next: ZoomView): void => {
    setView({ key, view: next });
  };
  const stageSize = (): { width: number; height: number } => {
    const box = stageRef.current?.getBoundingClientRect();
    return { width: box?.width ?? 0, height: box?.height ?? 0 };
  };
  const zoomTo = (zoom: number): void => {
    const { width, height } = stageSize();
    // Button and key zoom keeps the picture's centre where it is.
    const ratio = zoom / zoomView.zoom;
    setZoomView(constrain({ zoom, x: zoomView.x * ratio, y: zoomView.y * ratio }, width, height));
  };
  const go = (step: 1 | -1): void => {
    if (count > 1) onIndexChange((index + step + count) % count);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const zoomed = zoomView.zoom > MIN_ZOOM;
    const { width, height } = stageSize();
    const pan = (dx: number, dy: number): void => {
      setZoomView(constrain({ ...zoomView, x: zoomView.x + dx * width, y: zoomView.y + dy * height }, width, height));
    };
    switch (event.key) {
      case 'ArrowLeft':
        if (zoomed) pan(PAN_SHARE, 0);
        else go(rtl ? 1 : -1);
        break;
      case 'ArrowRight':
        if (zoomed) pan(-PAN_SHARE, 0);
        else go(rtl ? -1 : 1);
        break;
      case 'ArrowUp':
        if (!zoomed) return;
        pan(0, PAN_SHARE);
        break;
      case 'ArrowDown':
        if (!zoomed) return;
        pan(0, -PAN_SHARE);
        break;
      case '+':
      case '=':
        zoomTo(Math.min(zoomView.zoom * ZOOM_STEP, MAX_ZOOM));
        break;
      case '-':
        zoomTo(Math.max(zoomView.zoom / ZOOM_STEP, MIN_ZOOM));
        break;
      case '0':
        setZoomView(FIT);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={cx(styles['backdrop'], motion['exit'])} />
        <BaseDialog.Popup
          ref={popupRef}
          aria-label={label ?? t('ui.lightbox.label')}
          initialFocus={popupRef}
          data-ui="lightbox"
          className={cx(styles['popup'], motion['scale'], motion['exit'])}
          onKeyDown={onKeyDown}
        >
          <div className={styles['bar']}>
            <span role="status" className={styles['position']}>
              {count > 1
                ? t('ui.lightbox.position', { index: formatCount(index + 1), count: formatCount(count) })
                : null}
            </span>
            <div className={styles['zoom']}>
              <Control
                icon="zoomOut"
                label={t('ui.lightbox.zoomOut')}
                disabled={zoomView.zoom <= MIN_ZOOM}
                onClick={() => {
                  zoomTo(Math.max(zoomView.zoom / ZOOM_STEP, MIN_ZOOM));
                }}
              />
              <Pressable
                appearance="ghost"
                data-ui="button"
                className={styles['reset']}
                disabled={zoomView.zoom <= MIN_ZOOM}
                focusableWhenDisabled
                onClick={() => {
                  setZoomView(FIT);
                }}
              >
                {t('ui.lightbox.reset')}
              </Pressable>
              <span className={styles['percent']} aria-hidden="true">
                {t('ui.lightbox.zoom', { percent: formatCount(Math.round(zoomView.zoom * 100)) })}
              </span>
              <Control
                icon="zoomIn"
                label={t('ui.lightbox.zoomIn')}
                disabled={zoomView.zoom >= MAX_ZOOM}
                onClick={() => {
                  zoomTo(Math.min(zoomView.zoom * ZOOM_STEP, MAX_ZOOM));
                }}
              />
            </div>
            <BaseDialog.Close render={<IconButton icon="close" label={t('ui.dialog.close')} tooltip={false} />} />
          </div>
          <div className={styles['viewer']}>
            {count > 1 ? (
              <Control
                icon="chevronLeft"
                label={t('ui.lightbox.previous')}
                onClick={() => {
                  go(-1);
                }}
              />
            ) : null}
            <div ref={stageRef} className={styles['stage-frame']}>
              {current !== undefined ? (
                <ZoomStage
                  key={current.id}
                  src={current.src}
                  alt={current.alt}
                  view={zoomView}
                  onViewChange={setZoomView}
                  className={styles['stage']}
                />
              ) : null}
            </div>
            {count > 1 ? (
              <Control
                icon="chevronRight"
                label={t('ui.lightbox.next')}
                onClick={() => {
                  go(1);
                }}
              />
            ) : null}
          </div>
          {current?.caption !== undefined ? <div className={styles['caption']}>{current.caption}</div> : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
