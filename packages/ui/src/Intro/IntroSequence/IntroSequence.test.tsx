import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { useIntroHold } from './intro-context.ts';
import { INTRO_HOLD_CAP_MS, IntroSequence } from './IntroSequence.tsx';

afterEach(cleanup);

const label = t('gallery.mascot.intro.main');

function setup(ready: boolean, onFinish = vi.fn()) {
  const view = render(
    <IntroSequence ready={ready} onFinish={onFinish}>
      <p>{label}</p>
    </IntroSequence>,
  );
  const splash = () => view.container.querySelector('[data-ui="intro-splash"]');
  const rerender = (next: boolean) => {
    view.rerender(
      <IntroSequence ready={next} onFinish={onFinish}>
        <p>{label}</p>
      </IntroSequence>,
    );
  };
  return { ...view, splash, rerender, onFinish };
}

describe('IntroSequence', () => {
  it('holds a decorative splash with the mark over the UI until ready, the UI already in place', () => {
    const { splash } = setup(false);
    expect(splash()).toHaveAttribute('data-phase', 'splash');
    expect(splash()).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('fades the splash when ready, and ends with the fade', () => {
    const { splash, rerender, onFinish, container } = setup(false);
    rerender(true);
    expect(splash()).toHaveAttribute('data-phase', 'leaving');
    // Another element's animation ending does not end the intro; the splash's fade does.
    fireEvent.animationEnd(container.querySelector('p') as Element);
    expect(onFinish).not.toHaveBeenCalled();
    expect(splash()).toHaveAttribute('data-intro-end');
    fireEvent.animationEnd(splash() as Element);
    expect(splash()).toBeNull();
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('is skipped by any key or pointer press', () => {
    const { splash, onFinish } = setup(false);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(splash()).toBeNull();
    fireEvent.pointerDown(window);
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('starts leaving at once when it mounts ready', () => {
    const { splash } = setup(true);
    expect(splash()).toHaveAttribute('data-phase', 'leaving');
  });

  function Held({ pending }: { readonly pending: boolean }) {
    useIntroHold(pending);
    return <p>{label}</p>;
  }
  const held = (ready: boolean, pending: boolean) => (
    <IntroSequence ready={ready}>
      <Held pending={pending} />
    </IntroSequence>
  );
  const phaseOf = (container: HTMLElement) =>
    container.querySelector('[data-ui="intro-splash"]')?.getAttribute('data-phase') ?? null;

  it('holds the fade past ready while a page inside is still loading its first content', () => {
    const { container, rerender } = render(held(true, true));
    expect(phaseOf(container)).toBe('splash');
    rerender(held(true, false));
    expect(phaseOf(container)).toBe('leaving');
  });

  it('a hold released before ready changes nothing; ready then fades', () => {
    const { container, rerender } = render(held(false, true));
    rerender(held(false, false));
    expect(phaseOf(container)).toBe('splash');
    rerender(held(true, false));
    expect(phaseOf(container)).toBe('leaving');
  });

  it('caps a hold, so a page that never gets ready never keeps the splash up', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(held(true, true));
      act(() => {
        vi.advanceTimersByTime(INTRO_HOLD_CAP_MS - 1);
      });
      expect(phaseOf(container)).toBe('splash');
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(phaseOf(container)).toBe('leaving');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hold is a no-op outside an intro', () => {
    render(<Held pending />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
