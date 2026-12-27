/**
 * The kit's one `Activity`: React's own where the host's React has it, a plain pass-through where it does not.
 *
 * The kit renders on the HOST's React (docs/design/DESIGN.md § "Build the UI for three hosts"), and AutoHUB's plugin
 * pages run on Next 15.5's compiled React (a 19.2 canary without `Activity`), where a direct
 * `import { Activity } from 'react'` renders `undefined` as a component and throws. So the kit never imports it from
 * 'react' (the portability check refuses that, scripts/portability/host-react.ts); it imports this.
 *
 * React is read as a namespace and the export picked once, at module load, so no bundler emits a named import of an
 * export the host may not have. Without React's, a hidden boundary still keeps its children mounted (what was typed,
 * scroll and state survive); it only loses the pause: its effects keep running. Whoever hides it (a tab panel's
 * `hidden`) still hides it, so the person sees the same thing either way.
 */
import * as React from 'react';

export type ActivityProps = React.ActivityProps;

const hostActivity = (React as { readonly Activity?: React.ExoticComponent<ActivityProps> }).Activity;

function ActivityStandIn({ children }: ActivityProps) {
  return <>{children}</>;
}

const Boundary: React.ComponentType<ActivityProps> = hostActivity ?? ActivityStandIn;

export function Activity(props: ActivityProps) {
  return <Boundary {...props} />;
}
