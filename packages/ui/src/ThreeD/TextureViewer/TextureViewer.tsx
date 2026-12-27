/**
 * TextureViewer — a game texture (DDS, TGA, HDR, EXR) on a plane in a 3D view (the props' JSDoc in ../../types.ts says
 * when to use it). Two doors before any 3D code, as ModelViewer: this module (in the page's chunk) checks WebGL (the
 * fallback, and the file never downloaded, on a device without it) and loads the 3D chunk (../runtime.ts) behind a
 * stage of the same shape.
 */
import { lazy, Suspense } from 'react';
import type { TextureViewerProps } from '../../types.ts';
import { Scene3DFallback } from '../Scene3DFallback/Scene3DFallback.tsx';
import { webglSupport } from '../lib/webgl.ts';
import { Scene3DLoadingFrame } from '../Scene3D/Scene3DFrame.tsx';

const TextureViewerView = lazy(() => import('../runtime.ts').then((module) => ({ default: module.TextureViewerView })));

export function TextureViewer(props: TextureViewerProps) {
  const size = props.size ?? 'md';
  if (webglSupport() === 'unavailable') {
    return <Scene3DLoadingFrame size={size} busy={false} overlay={<Scene3DFallback reason="unavailable" />} />;
  }
  return (
    <Suspense fallback={<Scene3DLoadingFrame size={size} />}>
      <TextureViewerView {...props} />
    </Suspense>
  );
}
