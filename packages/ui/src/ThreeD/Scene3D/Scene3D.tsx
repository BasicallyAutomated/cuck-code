/**
 * Scene3D — a 3D view (the props' JSDoc in ../../types.ts says when to use it). Two doors before any 3D code: this
 * module (in the page's chunk) only reserves the stage and loads ./Scene3DDoor.tsx, which checks WebGL (the fallback,
 * with nothing more downloaded, on a device without it) and loads the 3D chunk (../runtime.ts) behind the frame
 * with its toolbar disabled.
 */
import { lazy, Suspense } from 'react';
import type { Scene3DProps } from '../../types.ts';
import { Scene3DPending } from './Scene3DPending.tsx';

const Scene3DDoor = lazy(() => import('./Scene3DDoor.tsx'));

export function Scene3D(props: Scene3DProps) {
  return (
    <Suspense fallback={<Scene3DPending size={props.size ?? 'md'} />}>
      <Scene3DDoor {...props} />
    </Suspense>
  );
}
