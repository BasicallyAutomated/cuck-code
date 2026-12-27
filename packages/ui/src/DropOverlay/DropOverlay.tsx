/**
 * DropOverlay — wraps an area so files can be dropped anywhere on it: while files are dragged over the area an
 * overlay (accent edge, soft tint, the upload icon and `label`) covers it, and a drop hands the files to `onFiles`.
 * Native drag events are wired outside JSX (the area is plain content, not a control); the overlay is
 * aria-hidden, because dropping is the pointer shortcut and the page's own button is the path every user has.
 */
import { useEffect, useRef, useState } from 'react';
import { useEffectEvent } from '../lib/use-effect-event.ts';
import type { DropOverlayProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import styles from './DropOverlay.module.css';

const DRAG_EVENTS = ['dragenter', 'dragover', 'dragleave', 'drop'] as const;

export function DropOverlay({ children, label, onFiles, disabled = false }: DropOverlayProps) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const onDragEvent = useEffectEvent((event: DragEvent) => {
    const area = areaRef.current;
    if (area === null || disabled || event.dataTransfer?.types.includes('Files') !== true) return;
    if (event.type === 'dragleave') {
      // Moving onto a child fires a leave on the area; only leaving the area itself ends the overlay.
      if (!(event.relatedTarget instanceof Node && area.contains(event.relatedTarget))) setDragging(false);
      return;
    }
    // Accepting the drag (preventDefault) is what makes the area a drop target.
    event.preventDefault();
    if (event.type === 'drop') {
      setDragging(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    } else {
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  });

  useEffect(() => {
    const area = areaRef.current;
    if (area === null) return undefined;
    const handle = (event: DragEvent): void => {
      onDragEvent(event);
    };
    for (const type of DRAG_EVENTS) area.addEventListener(type, handle);
    return () => {
      for (const type of DRAG_EVENTS) area.removeEventListener(type, handle);
    };
  }, []);

  return (
    <div ref={areaRef} className={styles['drop-overlay']} data-ui="drop-overlay">
      {children}
      {dragging && !disabled ? (
        <div className={styles['overlay']} aria-hidden="true">
          <div className={styles['message']}>
            <span className={styles['icon']}>
              <Icon name="upload" size="lg" />
            </span>
            <span className={styles['label']}>{label}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
