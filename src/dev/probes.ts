/**
 * Dev/e2e instrumentation: render counters, the `window.__app` test API and a CSP violation log.
 *
 * Compiled out of production: every export below picks its implementation from `__DEV_SURFACES__`, which
 * Vite replaces with a literal, so web/Tauri builds keep only empty functions (no listener, no global,
 * no registry). Dev surfaces exist in `vite` dev, `--mode e2e` and the Vitest projects.
 *
 * Importing this module (dev surfaces only) installs the CSP collector and registers `renderCounts`,
 * `resetRenderCounts` and `cspViolations` on `window.__app`.
 */
import { useLayoutEffect, useRef } from 'react';
import type { CspViolation, DevApi, DevApiName, RenderCount, RenderCounts } from './types.ts';

export type { CspViolation, DevApi, DevApiName, RenderCount, RenderCounts } from './types.ts';

// Enough to diagnose a broken policy without letting a violation loop grow memory without bound.
const MAX_CSP_VIOLATIONS = 200;

interface MutableCount {
  mounts: number;
  updates: number;
}

const renderCounts = new Map<string, MutableCount>();
const cspLog: CspViolation[] = [];

const noop = (): void => {
  // Production stand-in: intentionally empty.
};

// ── render probe ──────────────────────────────────────────────────────────────────────────────────

function recordCommit(id: string, phase: 'mount' | 'update'): void {
  let entry = renderCounts.get(id);
  if (!entry) {
    entry = { mounts: 0, updates: 0 };
    renderCounts.set(id, entry);
  }
  if (phase === 'mount') entry.mounts += 1;
  else entry.updates += 1;
}

interface LastCommit {
  readonly token: object;
  readonly id: string;
}

function useRenderProbeDev(id: string): void {
  // Opt out of the React Compiler: it would hoist the token below into a constant and hide every update.
  'use no memo';
  // A fresh object per render lets the effect tell a real commit from StrictMode's simulated
  // unmount/remount, which re-runs the SAME effect closure without rendering again.
  const token = {};
  const last = useRef<LastCommit | null>(null);
  // Layout effect: counts are readable synchronously after the commit (no wait for passive effects).
  useLayoutEffect(() => {
    const previous = last.current;
    if (previous?.token === token) return;
    last.current = { token, id };
    recordCommit(id, previous?.id === id ? 'update' : 'mount');
  });
}

function useRenderProbeOff(_id: string): void {
  // Production stand-in: no hooks, no work.
}

/**
 * Counts this component's commits under `id` (mount vs update). Call it INSIDE the memoized component
 * whose re-renders matter (rows, shell, sidebar, composer) — a wrapper outside the memo boundary would
 * count the parent's renders instead. Cheap enough for hot paths in dev; free in production.
 */
export const useRenderProbe: (id: string) => void = __DEV_SURFACES__ ? useRenderProbeDev : useRenderProbeOff;

/** Snapshot (plain object, safe to return from `page.evaluate`). */
export function getRenderCounts(): RenderCounts {
  if (!__DEV_SURFACES__) return {};
  const snapshot: Record<string, RenderCount> = {};
  for (const [id, { mounts, updates }] of renderCounts) snapshot[id] = { mounts, updates };
  return snapshot;
}

export function resetRenderCounts(): void {
  if (!__DEV_SURFACES__) return;
  renderCounts.clear();
}

// ── window.__app ──────────────────────────────────────────────────────────────────────────────────

/**
 * Exposes `fn` as `window.__app[name]` for tests. Returns an unregister function (a no-op if another
 * registration replaced it meanwhile, so a disposed service never removes its successor's hook).
 */
export function registerDevApi<K extends DevApiName>(name: K, fn: DevApi[K]): () => void {
  if (!__DEV_SURFACES__ || typeof window === 'undefined') return noop;
  const api: Partial<DevApi> = (window.__app ??= {});
  api[name] = fn;
  return () => {
    if (api[name] === fn) Reflect.deleteProperty(api, name);
  };
}

// ── CSP violations ────────────────────────────────────────────────────────────────────────────────

export function getCspViolations(): readonly CspViolation[] {
  if (!__DEV_SURFACES__) return [];
  return [...cspLog];
}

function recordCspViolation(event: SecurityPolicyViolationEvent): void {
  if (cspLog.length >= MAX_CSP_VIOLATIONS) return;
  cspLog.push({
    directive: event.effectiveDirective,
    blockedURI: event.blockedURI,
    sourceFile: event.sourceFile,
    lineNumber: event.lineNumber,
    columnNumber: event.columnNumber,
    sample: event.sample,
    disposition: event.disposition,
  });
}

function installDevProbes(): void {
  if (typeof document === 'undefined') return;
  // Capture on the document: the event is dispatched at the offending element and bubbles, but a
  // listener that stopped propagation below us must not hide a violation.
  document.addEventListener('securitypolicyviolation', recordCspViolation, { capture: true });
  registerDevApi('cspViolations', getCspViolations);
  registerDevApi('renderCounts', getRenderCounts);
  registerDevApi('resetRenderCounts', resetRenderCounts);
}

if (__DEV_SURFACES__) installDevProbes();
