/**
 * The kit's `Activity` on a host React that has none (AutoHUB's plugin pages: Next 15.5's compiled React 19.2
 * canary). Here `react` is that host: the real React with `Activity` taken away, as the kit's own source sees it. A
 * hidden boundary keeps its children mounted, so what was typed survives a hide and a show.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { Activity } from './activity.tsx';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // Present-but-undefined, as on the host (vitest's mock would otherwise throw on a missing key).
  const host = { ...actual, Activity: undefined };
  return { ...host, default: host };
});

afterEach(cleanup);

const label = (text: string): CopyText => text as CopyText;

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <Button
      onClick={() => {
        setCount(count + 1);
      }}
    >
      {label(`count ${String(count)}`)}
    </Button>
  );
}

describe('Activity on a host React without it', () => {
  it('the host React really lacks Activity (the mock holds)', async () => {
    const react = await import('react');
    expect((react as Record<string, unknown>)['Activity']).toBeUndefined();
  });

  it('keeps a hidden boundary mounted, with its state', () => {
    const { rerender } = render(
      <Activity mode="visible">
        <Counter />
      </Activity>,
    );
    fireEvent.click(screen.getByText('count 0'));
    rerender(
      <Activity mode="hidden">
        <Counter />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <Counter />
      </Activity>,
    );
    expect(screen.getByText('count 1')).toBeTruthy();
  });
});
