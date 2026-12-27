/**
 * The camera's moves over OrbitControls (part of the 3D chunk): a plain object made when the canvas is there and
 * disposed with it (three.js objects are mutable by design; React only creates, wires and releases it). See
 * ./rig.tsx for the rules.
 */
import { MathUtils, Spherical, Vector3, type PerspectiveCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { HomeView } from './home-view.ts';

/** How close to the poles the camera may turn (radians), so "up" never flips. */
const POLE_MARGIN = 0.01;
const AUTO_ROTATE_SPEED = 0.8;

const easeInOut = (share: number): number => (share < 0.5 ? 2 * share * share : 1 - (-2 * share + 2) ** 2 / 2);

interface Glide {
  readonly fromPosition: Vector3;
  readonly fromTarget: Vector3;
  readonly to: HomeView;
  readonly durationMs: number;
  startedAt: number | null;
}

/** The camera's moves over OrbitControls (see the header). */
export class CameraMover {
  private readonly controls: OrbitControls;
  private readonly camera: PerspectiveCamera;
  private readonly invalidate: () => void;
  private home: HomeView | null = null;
  private glide: Glide | null = null;
  /** The person moved the camera: auto-rotation stops for good (it would fight them). */
  private handled = false;

  constructor(camera: PerspectiveCamera, element: HTMLElement, invalidate: () => void) {
    this.camera = camera;
    this.invalidate = invalidate;
    const controls = new OrbitControls(camera, element);
    controls.screenSpacePanning = true;
    controls.minPolarAngle = POLE_MARGIN;
    controls.maxPolarAngle = Math.PI - POLE_MARGIN;
    controls.autoRotateSpeed = AUTO_ROTATE_SPEED;
    controls.addEventListener('change', this.onChange);
    controls.addEventListener('start', this.onStart);
    this.controls = controls;
  }

  private readonly onChange = (): void => {
    this.invalidate();
  };

  private readonly onStart = (): void => {
    this.glide = null;
    this.handled = true;
  };

  setPan(pan: boolean): void {
    this.controls.enablePan = pan;
  }

  /** A new home view: the first is where the camera starts, a later one (a new model) is glided to. */
  setHome(home: HomeView, glideMs: number): void {
    const first = this.home === null;
    this.home = home;
    this.controls.minDistance = home.minDistance;
    this.controls.maxDistance = home.maxDistance;
    this.camera.near = home.near;
    this.camera.far = home.far;
    this.camera.updateProjectionMatrix();
    this.goHome(first ? 0 : glideMs);
  }

  /** Back to the home view: a glide of `glideMs`, or a jump for 0. */
  goHome(glideMs: number): void {
    const home = this.home;
    if (home === null) return;
    if (glideMs <= 0) {
      this.glide = null;
      this.camera.position.copy(home.position);
      this.controls.target.copy(home.target);
      this.controls.update();
      this.invalidate();
      return;
    }
    this.glide = {
      fromPosition: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      to: home,
      durationMs: glideMs,
      startedAt: null,
    };
    this.invalidate();
  }

  private offset(): Vector3 {
    return this.camera.position.clone().sub(this.controls.target);
  }

  private settle(): void {
    this.glide = null;
    this.handled = true;
    this.controls.update();
    this.invalidate();
  }

  zoom(factor: number): void {
    if (!(factor > 0)) return;
    const from = this.offset();
    const distance = MathUtils.clamp(from.length() / factor, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).add(from.setLength(distance));
    this.settle();
  }

  orbit(azimuth: number, polar: number): void {
    const spherical = new Spherical().setFromVector3(this.offset());
    spherical.theta += azimuth;
    spherical.phi = MathUtils.clamp(spherical.phi + polar, POLE_MARGIN, Math.PI - POLE_MARGIN);
    this.camera.position.copy(this.controls.target).add(new Vector3().setFromSpherical(spherical));
    this.settle();
  }

  pan(x: number, y: number): void {
    if (!this.controls.enablePan) return;
    const distance = this.offset().length();
    this.camera.updateMatrix();
    const right = new Vector3().setFromMatrixColumn(this.camera.matrix, 0).multiplyScalar(x * distance);
    const up = new Vector3().setFromMatrixColumn(this.camera.matrix, 1).multiplyScalar(y * distance);
    const move = right.add(up);
    this.camera.position.add(move);
    this.controls.target.add(move);
    this.settle();
  }

  /** One frame: the glide's next step, then auto-rotation while it is wanted and the person has not moved. */
  frame(nowMs: number, deltaSeconds: number, rotate: boolean): void {
    const glide = this.glide;
    if (glide !== null) {
      glide.startedAt ??= nowMs;
      const share = Math.min(1, (nowMs - glide.startedAt) / glide.durationMs);
      const eased = easeInOut(share);
      this.camera.position.lerpVectors(glide.fromPosition, glide.to.position, eased);
      this.controls.target.lerpVectors(glide.fromTarget, glide.to.target, eased);
      this.controls.update();
      if (share >= 1) this.glide = null;
      else this.invalidate();
    }
    this.controls.autoRotate = rotate && !this.handled && this.glide === null;
    if (this.controls.autoRotate) this.controls.update(deltaSeconds);
  }

  dispose(): void {
    this.controls.removeEventListener('change', this.onChange);
    this.controls.removeEventListener('start', this.onStart);
    this.controls.dispose();
  }
}
