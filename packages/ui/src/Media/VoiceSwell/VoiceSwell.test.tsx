import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceSwell } from './VoiceSwell.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VoiceSwell', () => {
  it('is decorative, three lines, and says its activity to the stylesheet', () => {
    const { container } = render(<VoiceSwell activity="thinking" />);
    const svg = container.querySelector('[data-ui="voice-swell"]');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('data-activity', 'thinking');
    expect(svg?.querySelectorAll('path')).toHaveLength(3);
  });

  it('follows the level once per frame while live, and stops when it is not', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const level = vi.fn(() => 1);
    const { container, rerender } = render(<VoiceSwell activity="speaking" level={level} />);
    frames.shift()?.(0);
    const svg = container.querySelector<SVGSVGElement>('[data-ui="voice-swell"]');
    expect(level).toHaveBeenCalled();
    expect(Number(svg?.style.getPropertyValue('--_level'))).toBeGreaterThan(0);
    rerender(<VoiceSwell activity="paused" level={level} />);
    expect(svg?.style.getPropertyValue('--_level')).toBe('');
  });

  it('never animates per frame under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
    const raf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    render(<VoiceSwell activity="speaking" level={() => 1} />);
    expect(raf).not.toHaveBeenCalled();
  });
});
