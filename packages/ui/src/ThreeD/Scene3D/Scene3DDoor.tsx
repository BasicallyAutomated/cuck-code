/**
 * Scene3D's door (loaded by ./Scene3D.tsx; the props' JSDoc in ../../types.ts says when to use it): the
 * engine (three.js, @react-three/fiber and the view) is the 3D chunk, ../runtime.ts, loaded the first time a 3D view
 * mounts; until then the frame holds its place with the toolbar disabled, so nothing shifts when it arrives. A
 * device without WebGL gets the fallback here, without downloading the engine at all.
 */
import { lazy, Suspense } from 'react';
import type { Scene3DProps } from '../../types.ts';
import { Scene3DFallback } from '../Scene3DFallback/Scene3DFallback.tsx';
import { webglSupport } from '../lib/webgl.ts';
import { Scene3DLoadingFrame } from './Scene3DFrame.tsx';

const Scene3DView = lazy(() => import('../runtime.ts').then((module) => ({ default: module.Scene3DView })));

export default function Scene3DDoor(props: Scene3DProps) {
  const size = props.size ?? 'md';
  if (webglSupport() === 'unavailable') {
    return (
      <Scene3DLoadingFrame
        size={size}
        busy={false}
        {...(props.toolbar ? { groups: props.toolbar } : {})}
        overlay={<Scene3DFallback reason="unavailable" />}
      />
    );
  }
  return (
    <Suspense fallback={<Scene3DLoadingFrame size={size} {...(props.toolbar ? { groups: props.toolbar } : {})} />}>
      <Scene3DView {...props} />
    </Suspense>
  );
}
