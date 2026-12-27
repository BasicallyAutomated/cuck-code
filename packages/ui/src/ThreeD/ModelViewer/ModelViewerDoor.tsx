/**
 * ModelViewer's door (loaded by ./ModelViewer.tsx; the props' JSDoc in ../../types.ts says when to use it). It is
 * only the door: downloading, checking, parsing and drawing are the 3D chunk (../runtime.ts), loaded the first time
 * a viewer mounts; until then the frame holds its place with the toolbar disabled. A device without WebGL gets the
 * fallback here, and its model is never downloaded.
 */
import { lazy, Suspense } from 'react';
import type { ModelViewerProps } from '../../types.ts';
import { Scene3DFallback } from '../Scene3DFallback/Scene3DFallback.tsx';
import { webglSupport } from '../lib/webgl.ts';
import { Scene3DLoadingFrame } from '../Scene3D/Scene3DFrame.tsx';
import { DEFAULT_DISPLAY, displayGroup } from './display.ts';

const ModelViewerView = lazy(() => import('../runtime.ts').then((module) => ({ default: module.ModelViewerView })));

export default function ModelViewerDoor(props: ModelViewerProps) {
  const size = props.size ?? 'md';
  if (webglSupport() === 'unavailable') {
    return (
      <Scene3DLoadingFrame
        size={size}
        busy={false}
        groups={[displayGroup({ ...DEFAULT_DISPLAY, ...props.defaultDisplay }, null)]}
        overlay={<Scene3DFallback reason="unavailable" />}
      />
    );
  }
  return (
    <Suspense
      fallback={
        <Scene3DLoadingFrame
          size={size}
          groups={[displayGroup({ ...DEFAULT_DISPLAY, ...props.defaultDisplay }, null)]}
        />
      }
    >
      <ModelViewerView {...props} />
    </Suspense>
  );
}
