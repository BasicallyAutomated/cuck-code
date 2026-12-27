/**
 * ModelViewer — a glTF model in a 3D view (the props' JSDoc in ../../types.ts says when to use it). Two doors before
 * any 3D code: this module (in the page's chunk) only reserves the stage and loads ./ModelViewerDoor.tsx, which checks
 * WebGL (the fallback, and the model never downloaded, on a device without it) and loads the 3D chunk
 * (../runtime.ts) behind the frame with its toolbar disabled.
 */
import { lazy, Suspense } from 'react';
import type { ModelViewerProps } from '../../types.ts';
import { Scene3DPending } from '../Scene3D/Scene3DPending.tsx';

const ModelViewerDoor = lazy(() => import('./ModelViewerDoor.tsx'));

export function ModelViewer(props: ModelViewerProps) {
  return (
    <Suspense fallback={<Scene3DPending size={props.size ?? 'md'} />}>
      <ModelViewerDoor {...props} />
    </Suspense>
  );
}
