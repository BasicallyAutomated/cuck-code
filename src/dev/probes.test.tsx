import { act, render } from '@testing-library/react';
import { memo, StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Probes = typeof import('./probes.ts');

/**
 * The unit project injects Vite `define`s as globals at runtime (not by static replacement), so a fresh
 * module evaluated after `vi.stubGlobal` sees the stubbed flag — the same branch a production build bakes in.
 */
async function loadProbes(devSurfaces: boolean): Promise<Probes> {
  vi.stubGlobal('__DEV_SURFACES__', devSurfaces);
  vi.resetModules();
  return import('./probes.ts');
}

function violationEvent(fields: Partial<Record<keyof SecurityPolicyViolationEvent, unknown>>): Event {
  // jsdom has no SecurityPolicyViolationEvent; the collector only reads plain fields.
  const event = new Event('securitypolicyviolation', { bubbles: true, composed: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
  return event;
}

const sampleViolation = {
  effectiveDirective: 'style-src-attr',
  blockedURI: 'inline',
  sourceFile: 'http://localhost/assets/index.js',
  lineNumber: 12,
  columnNumber: 3,
  sample: '',
  disposition: 'enforce',
} as const;

beforeEach(() => {
  delete window.__app;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('dev probes with __DEV_SURFACES__ = true', () => {
  it('counts commits of a memoized component, not bailed-out renders', async () => {
    const probes = await loadProbes(true);
    const Row = memo(function Row({ id, text }: { readonly id: string; readonly text: string }) {
      probes.useRenderProbe(id);
      return <p>{text}</p>;
    });
    let setText: (text: string) => void = () => undefined;
    let setTick: (tick: number) => void = () => undefined;
    function List() {
      const [text, setTextState] = useState('a');
      const [tick, setTickState] = useState(0);
      setText = setTextState;
      setTick = setTickState;
      return (
        <div data-tick={tick}>
          <Row id="row:active" text={text} />
          <Row id="row:static" text="fixed" />
        </div>
      );
    }
    render(<List />);
    expect(probes.getRenderCounts()).toEqual({
      'row:active': { mounts: 1, updates: 0 },
      'row:static': { mounts: 1, updates: 0 },
    });

    act(() => {
      setText('ab');
    });
    act(() => {
      setText('abc');
    });
    // Parent re-render with unchanged row props: memo bails out, so nothing is counted.
    act(() => {
      setTick(1);
    });
    expect(probes.getRenderCounts()).toEqual({
      'row:active': { mounts: 1, updates: 2 },
      'row:static': { mounts: 1, updates: 0 },
    });
  });

  it('counts a StrictMode mount once and a remount as a new mount', async () => {
    const probes = await loadProbes(true);
    function Probe({ id }: { readonly id: string }) {
      probes.useRenderProbe(id);
      return null;
    }
    const view = render(
      <StrictMode>
        <Probe id="shell" />
      </StrictMode>,
    );
    expect(probes.getRenderCounts()).toEqual({ shell: { mounts: 1, updates: 0 } });

    view.unmount();
    render(
      <StrictMode>
        <Probe id="shell" />
      </StrictMode>,
    );
    expect(probes.getRenderCounts()).toEqual({ shell: { mounts: 2, updates: 0 } });
  });

  it('treats an id change on the same instance as a mount of the new id', async () => {
    const probes = await loadProbes(true);
    function Probe({ id }: { readonly id: string }) {
      probes.useRenderProbe(id);
      return null;
    }
    const view = render(<Probe id="row:1" />);
    view.rerender(<Probe id="row:2" />);
    expect(probes.getRenderCounts()).toEqual({
      'row:1': { mounts: 1, updates: 0 },
      'row:2': { mounts: 1, updates: 0 },
    });
  });

  it('resets counters and returns detached snapshots', async () => {
    const probes = await loadProbes(true);
    function Probe() {
      probes.useRenderProbe('composer');
      return null;
    }
    render(<Probe />);
    const snapshot = probes.getRenderCounts();
    probes.resetRenderCounts();
    expect(probes.getRenderCounts()).toEqual({});
    expect(snapshot).toEqual({ composer: { mounts: 1, updates: 0 } });
  });

  it('exposes its own hooks on window.__app at import', async () => {
    const probes = await loadProbes(true);
    function Probe() {
      probes.useRenderProbe('sidebar');
      return null;
    }
    render(<Probe />);
    const api = window.__app;
    expect(Object.keys(api ?? {}).sort()).toEqual(['cspViolations', 'renderCounts', 'resetRenderCounts']);
    expect(api?.renderCounts?.()).toEqual({ sidebar: { mounts: 1, updates: 0 } });
    api?.resetRenderCounts?.();
    expect(probes.getRenderCounts()).toEqual({});
  });

  it('registers and unregisters slice hooks without removing a successor', async () => {
    const probes = await loadProbes(true);
    const first = vi.fn(() => Promise.resolve());
    const second = vi.fn(() => Promise.resolve());
    const unregisterFirst = probes.registerDevApi('preloadMessages', first);
    expect(window.__app?.preloadMessages).toBe(first);

    const unregisterSecond = probes.registerDevApi('preloadMessages', second);
    unregisterFirst();
    expect(window.__app?.preloadMessages).toBe(second);

    unregisterSecond();
    expect(window.__app && 'preloadMessages' in window.__app).toBe(false);
  });

  it('collects securitypolicyviolation events from import time', async () => {
    const probes = await loadProbes(true);
    document.body.dispatchEvent(violationEvent(sampleViolation));
    const expected = {
      directive: 'style-src-attr',
      blockedURI: 'inline',
      sourceFile: 'http://localhost/assets/index.js',
      lineNumber: 12,
      columnNumber: 3,
      sample: '',
      disposition: 'enforce',
    };
    expect(probes.getCspViolations()).toEqual([expected]);
    expect(window.__app?.cspViolations?.()).toEqual([expected]);
  });

  it('caps the CSP log', async () => {
    const probes = await loadProbes(true);
    for (let i = 0; i < 250; i += 1) document.dispatchEvent(violationEvent(sampleViolation));
    expect(probes.getCspViolations()).toHaveLength(200);
  });
});

describe('dev probes with __DEV_SURFACES__ = false (production)', () => {
  it('installs nothing at import', async () => {
    const addListener = vi.spyOn(document, 'addEventListener');
    const probes = await loadProbes(false);
    expect(addListener).not.toHaveBeenCalledWith('securitypolicyviolation', expect.anything(), expect.anything());
    expect(window.__app).toBeUndefined();

    document.dispatchEvent(violationEvent(sampleViolation));
    expect(probes.getCspViolations()).toEqual([]);
  });

  it('turns every export into a no-op', async () => {
    const probes = await loadProbes(false);
    const Row = memo(function Row({ text }: { readonly text: string }) {
      probes.useRenderProbe('row');
      return <p>{text}</p>;
    });
    const view = render(<Row text="a" />);
    view.rerender(<Row text="b" />);
    expect(probes.getRenderCounts()).toEqual({});
    probes.resetRenderCounts();

    const unregister = probes.registerDevApi('requestLog', () => Promise.resolve([]));
    expect(window.__app).toBeUndefined();
    expect(unregister).not.toThrow();
  });
});
