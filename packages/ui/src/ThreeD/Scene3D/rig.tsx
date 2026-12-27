/**
 * The camera rig of a Scene3D (part of the 3D chunk): OrbitControls on the canvas for the pointer (drag turns,
 * wheel or pinch zooms, right or Shift drag and two fingers move), and the same moves for the keys and the toolbar
 * (Scene3DHandle). Frames are drawn on demand: every change of the controls asks for one frame (`invalidate`); a
 * glide back to the home view and auto-rotation ask frame by frame while they run.
 *
 * Limits: the zoom stays between the view's min and max distance (default 0.25× and 6× the starting distance); the
 * camera never flips over the poles; the clipping planes follow the distances so close-ups and far views both draw.
 *
 * The moves live in CameraMover (./camera-mover.ts); the rig hands its Scene3DHandle up through `onHandle` once the
 * canvas is there (and null when it goes), so the toolbar and the keys work from state, not from a ref.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useLayoutEffect, useRef } from 'react';
import type { PerspectiveCamera } from 'three';
import type { Scene3DHandle, Scene3DView } from '../../types.ts';
import { CameraMover } from './camera-mover.ts';
import { homeView } from './home-view.ts';

export interface CameraRigProps {
  readonly view: Scene3DView;
  readonly pan: boolean;
  /** Auto-rotation is wanted (the caller already left it off under reduced motion). */
  readonly rotate: boolean;
  /** How long a glide takes, read when one starts (0: jump, as under reduced motion). */
  readonly glideMs: () => number;
  /** The camera's handle once the canvas is there; null when it goes. */
  readonly onHandle: (handle: Scene3DHandle | null) => void;
}

export function CameraRig({ view, pan, rotate, glideMs, onHandle }: CameraRigProps) {
  const get = useThree((state) => state.get);
  // A new camera (or renderer) gets a new mover.
  const camera = useThree((state) => state.camera);
  const element = useThree((state) => state.gl.domElement);
  const mover = useRef<CameraMover | null>(null);
  const latest = useRef({ glideMs, onHandle });
  useLayoutEffect(() => {
    latest.current = { glideMs, onHandle };
  });

  useLayoutEffect(() => {
    const created = new CameraMover(camera as PerspectiveCamera, element, get().invalidate);
    mover.current = created;
    const report = latest.current.onHandle;
    report({
      resetView: () => {
        created.goHome(latest.current.glideMs());
      },
      zoom: (factor) => {
        created.zoom(factor);
      },
      orbit: (azimuth, polar) => {
        created.orbit(azimuth, polar);
      },
      pan: (x, y) => {
        created.pan(x, y);
      },
    });
    return () => {
      report(null);
      created.dispose();
      mover.current = null;
    };
  }, [camera, element, get]);

  useLayoutEffect(() => {
    mover.current?.setPan(pan);
  }, [pan, camera, element]);

  // The view's numbers, not its identity: a caller's new literal for the same view must not move the camera.
  const viewKey = JSON.stringify(view);
  useLayoutEffect(() => {
    mover.current?.setHome(homeView(JSON.parse(viewKey) as Scene3DView), latest.current.glideMs());
  }, [viewKey, camera, element]);

  useFrame((state, delta) => {
    mover.current?.frame(state.clock.elapsedTime * 1000, delta, rotate);
  });

  return null;
}
