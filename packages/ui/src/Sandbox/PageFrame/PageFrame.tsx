/**
 * PageFrame — a web page from another origin (a project's preview) in a sandboxed frame: filling its box, or at a
 * device's viewport size, shrunk to fit the box when it is larger. The frame's window is reached through `ref`
 * (`contentWindow`, for messages both ways). Changing `size` resizes the page; it never reloads it.
 */
import { useEffect, useRef, useState } from 'react';
import type { PageFrameProps } from '../../types.ts';
import { fitScale } from './fit.ts';
import styles from './PageFrame.module.css';

/** Scripts, forms, popups and pointer lock; never same-origin, so the page stays at an opaque origin. */
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-pointer-lock';

export function PageFrame({ src, title, size, fit = true, onScale, ref }: PageFrameProps) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = box.current;
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const scale = fit ? fitScale(size, room) : 1;
  useEffect(() => {
    onScale?.(scale);
  }, [onScale, scale]);

  return (
    <div ref={box} className={styles['page-frame']} data-ui="page-frame" data-sized={size === null ? 'fill' : 'device'}>
      <div
        className={styles['device']}
        style={
          size === null
            ? undefined
            : { inlineSize: `${String(size.width * scale)}px`, blockSize: `${String(size.height * scale)}px` }
        }
      >
        <iframe
          ref={ref}
          className={styles['frame']}
          src={src}
          title={title}
          sandbox={SANDBOX}
          referrerPolicy="no-referrer"
          style={
            size === null
              ? undefined
              : {
                  inlineSize: `${String(size.width)}px`,
                  blockSize: `${String(size.height)}px`,
                  transform: `scale(${String(scale)})`,
                }
          }
        />
      </div>
    </div>
  );
}
