import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { preloadModule, useLazyModule } from './lazy-module.ts';

afterEach(cleanup);

/** The last error state's retry, for the test to call. */
const retries: (() => void)[] = [];

function Probe({ load }: { readonly load: () => Promise<{ readonly name: string }> }) {
  const state = useLazyModule(load);
  if (state.status === 'ready') return <p>{state.module.name}</p>;
  if (state.status === 'error') {
    retries.push(state.retry);
    return <p>failed</p>;
  }
  return <p>loading</p>;
}

describe('useLazyModule', () => {
  it('loads once, then renders the module synchronously on a remount', async () => {
    const load = vi.fn(() => Promise.resolve({ name: 'engine' }));
    const first = render(<Probe load={load} />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(await screen.findByText('engine')).toBeInTheDocument();
    first.unmount();
    render(<Probe load={load} />);
    // No fallback frame: the cached module is there on the first render.
    expect(screen.getByText('engine')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure: retry loads again', async () => {
    let fail = true;
    const load = vi.fn(() => (fail ? Promise.reject(new Error('chunk')) : Promise.resolve({ name: 'second try' })));
    render(<Probe load={load} />);
    expect(await screen.findByText('failed')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
    fail = false;
    act(() => {
      retries.at(-1)?.();
    });
    expect(await screen.findByText('second try')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares one load between preloadModule and the hook', async () => {
    const load = vi.fn(() => Promise.resolve({ name: 'shared' }));
    await preloadModule(load);
    render(<Probe load={load} />);
    expect(screen.getByText('shared')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
