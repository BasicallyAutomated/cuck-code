/**
 * The kit on a host React that has no `useEffectEvent` (AutoHUB's plugin pages run on Next 15.5's compiled React
 * 19.2 canary, which lacks it: "(0, useEffectEvent) is not a function" from a drag handler, 2026-11-22). Here
 * `react` is that host: the real React with `useEffectEvent` taken away, as the kit's own source sees it.
 */
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { DropOverlay } from '../DropOverlay/DropOverlay.tsx';
import { useEffectEvent } from './use-effect-event.ts';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // Present-but-undefined, as on the host (vitest's mock would otherwise throw on a missing key).
  const host = { ...actual, useEffectEvent: undefined };
  return { ...host, default: host };
});

afterEach(cleanup);

/** Registers ONE native listener on mount (no deps) and records the event function each render returned. */
function Probe({ onPing, seen }: { readonly onPing: (n: number) => void; readonly seen: unknown[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const ping = useEffectEvent((event: Event) => {
    onPing(event.timeStamp >= 0 ? 1 : 0);
  });
  // Every commit records the function this render returned (an effect may hold it; render may not call it).
  useLayoutEffect(() => {
    seen.push(ping);
  });
  useEffect(() => {
    const target = ref.current;
    if (target === null) return undefined;
    const listener = (event: Event): void => {
      ping(event);
    };
    target.addEventListener('ping', listener);
    return () => {
      target.removeEventListener('ping', listener);
    };
    // The point of the hook: the listener is attached once and still reaches the latest callback.
  }, []);
  return <span ref={ref}>probe</span>;
}

describe('useEffectEvent on a host React without it', () => {
  it('the host React really lacks useEffectEvent (the mock holds)', async () => {
    const react = await import('react');
    expect((react as Record<string, unknown>)['useEffectEvent']).toBeUndefined();
    expect((react.default as unknown as Record<string, unknown>)['useEffectEvent']).toBeUndefined();
  });

  it('calls the latest callback through a function whose identity is stable across renders', () => {
    const first = vi.fn();
    const second = vi.fn();
    const seen: unknown[] = [];
    const { rerender } = render(<Probe onPing={first} seen={seen} />);
    rerender(<Probe onPing={second} seen={seen} />);
    rerender(<Probe onPing={second} seen={seen} />);
    fireEvent(screen.getByText('probe'), new Event('ping'));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(new Set(seen).size).toBe(1);
  });

  it('DropOverlay renders and hands a drop to the latest onFiles', () => {
    const stale = vi.fn();
    const latest = vi.fn();
    const content = t('gallery.filesPeople.dropOverlay.content');
    const label = t('gallery.filesPeople.dropOverlay.label');
    const { rerender } = render(
      <DropOverlay label={label} onFiles={stale}>
        <p>{content}</p>
      </DropOverlay>,
    );
    rerender(
      <DropOverlay label={label} onFiles={latest}>
        <p>{content}</p>
      </DropOverlay>,
    );
    const area = screen.getByText(content);
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const dataTransfer = (files: readonly File[]) => ({ types: ['Files'], files, dropEffect: 'none' });
    fireEvent(area, createEvent.dragEnter(area, { dataTransfer: dataTransfer([]) }));
    fireEvent(area, createEvent.drop(area, { dataTransfer: dataTransfer([file]) }));
    expect(latest).toHaveBeenCalledWith([file]);
    expect(stale).not.toHaveBeenCalled();
  });
});
