/** The Forks tab's own chunk: loaded when the tab opens, not with the Code tab. */
import { lazy } from 'react';

export const LazyWorkTogetherView = lazy(() =>
  import('./ServedWorkTogether.tsx').then((module) => ({ default: module.ServedWorkTogether })),
);
