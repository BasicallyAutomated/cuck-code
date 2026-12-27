/**
 * The kit's one `useEffectEvent`: React's own where the host's React has it, a ref-backed stand-in where it does not.
 *
 * The kit renders on the HOST's React (docs/design/DESIGN.md § "Build the UI for three hosts"), and not every host's
 * React has `useEffectEvent`: AutoHUB's plugin pages run on Next 15.5's compiled React (a 19.2 canary without it),
 * where a direct `import { useEffectEvent } from 'react'` became "(0, useEffectEvent) is not a function" in the
 * first drag handler (2026-11-22). So the kit never imports it from 'react' (the portability check refuses that);
 * it imports this.
 *
 * React is read as a namespace and the property picked once, at module load, so no bundler emits a named import of
 * an export the host may not have. The stand-in keeps the latest callback in a ref, updated in an insertion effect
 * (before any layout or passive effect, so every effect sees this render's callback), and returns one function for
 * the component's whole life that calls it. Like React's, it is for effects and event listeners, not for render.
 */
import * as React from 'react';

type EventFunction = (...args: never[]) => unknown;

const hostUseEffectEvent = (React as { readonly useEffectEvent?: <T extends EventFunction>(callback: T) => T })
  .useEffectEvent;

function useEffectEventStandIn<T extends EventFunction>(callback: T): T {
  const latest = React.useRef(callback);
  React.useInsertionEffect(() => {
    latest.current = callback;
  });
  const [stable] = React.useState(() => ((...args: Parameters<T>) => latest.current(...args)) as T);
  return stable;
}

export const useEffectEvent: <T extends EventFunction>(callback: T) => T =
  typeof hostUseEffectEvent === 'function' ? hostUseEffectEvent : useEffectEventStandIn;
