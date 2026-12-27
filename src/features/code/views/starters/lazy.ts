/** The Starters tab's own chunk: loaded when the tab opens, not with the Code tab. */
import { lazy } from 'react';

export const LazyStartersView = lazy(() =>
  import('./ServedStarters.tsx').then((module) => ({ default: module.ServedStarters })),
);
