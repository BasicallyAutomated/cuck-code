/** A Scene3D's home view with its zoom limits and clipping planes filled in (part of the 3D chunk). */
import { Vector3 } from 'three';
import type { Scene3DView } from '../../types.ts';

const DEFAULT_MIN_SHARE = 0.25;
const DEFAULT_MAX_SHARE = 6;

export interface HomeView {
  readonly position: Vector3;
  readonly target: Vector3;
  readonly minDistance: number;
  readonly maxDistance: number;
  readonly near: number;
  readonly far: number;
}

/**
 * The zoom stays between the view's min and max distance (default 0.25× and 6× the starting distance); the clipping
 * planes follow them, so close-ups and far views both draw without the depth buffer losing precision.
 */
export function homeView(view: Scene3DView): HomeView {
  const position = new Vector3(...view.position);
  const target = new Vector3(...view.target);
  const distance = Math.max(position.distanceTo(target), Number.EPSILON);
  const minDistance = view.minDistance ?? distance * DEFAULT_MIN_SHARE;
  const maxDistance = Math.max(view.maxDistance ?? distance * DEFAULT_MAX_SHARE, minDistance);
  return {
    position,
    target,
    minDistance,
    maxDistance,
    near: Math.max(minDistance / 100, distance / 10_000),
    far: maxDistance * 20,
  };
}
