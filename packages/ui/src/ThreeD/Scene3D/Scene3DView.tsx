/**
 * Scene3D's view (part of the 3D chunk, ../runtime.ts): the frame, the toolbar, the focusable surface and the
 * @react-three/fiber canvas with the camera rig, the brand lights and the background. Scene3D.tsx is its door.
 *
 *  - Rendering: `frameloop` is "demand" (a frame when something changed), "always" only while `animating` or
 *    auto-rotating, and "never" while the stage is off screen or the page hidden (useDrawing); a frame is asked for
 *    when it comes back.
 *  - Colours: the palette's tokens resolved at the stage (resolved-tokens), read again when the scheme or the theme
 *    changes; lights take the brand's hue at a fixed brightness (`lift`).
 *  - Failure: a WebGL context the GPU drops pauses the view: the loss is prevented from being final (so the browser
 *    may restore it), the canvas stays mounted but hidden under Scene3DFallback `lost`, nothing is drawn, and when
 *    the browser restores the context (`webglcontextrestored`; three.js rebuilds its GPU state) the view draws
 *    again on its own. Reload view starts a fresh canvas meanwhile (a context the browser never gives back). A
 *    canvas that cannot start shows `failed` with Reload view. Unmounting releases the renderer and its context
 *    (@react-three/fiber's teardown: dispose, then forceContextLoss), so mounting and unmounting views never piles
 *    up contexts.
 */
import { Canvas, useThree } from '@react-three/fiber';
import {
  Component,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Color } from 'three';
import type {
  Scene3DFallbackReason,
  Scene3DHandle,
  Scene3DProps,
  Scene3DView as Scene3DViewSpec,
} from '../../types.ts';
import { ApplicationSurface } from '../../primitives/ApplicationSurface.tsx';
import { cx } from '../../lib/cx.ts';
import { readTokenColors, watchColorScheme } from '../../lib/resolved-tokens.ts';
import { Toolbar } from '../../Toolbar/Toolbar.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import { t } from '../../adapters/strings.ts';
import { Scene3DFallback } from '../Scene3DFallback/Scene3DFallback.tsx';
import { usePrefersReducedMotion } from '../../lib/motion.ts';
import { readDurationMs, useDrawing } from '../lib/motion.ts';
import { flattenPalette, SCENE_PALETTE, Scene3DPaletteContext, type Scene3DPalette } from '../lib/palette.ts';
import { disabledGroup, sceneDescription, sceneKeyCommand, sceneViewGroup } from './controls.ts';
import { CameraRig } from './rig.tsx';
import { Scene3DFrame, Scene3DLoadingFrame } from './Scene3DFrame.tsx';
import styles from './Scene3D.module.css';

const DEFAULT_VIEW: Scene3DViewSpec = { position: [3, 2.2, 4], target: [0, 0, 0] };
const DEFAULT_FOV = 45;
/** Device pixel ratio range: sharp on high-density screens, never more than twice the pixels. */
const DPR: [number, number] = [1, 2];
const GL_OPTIONS = { antialias: true } as const;

/** A colour at a fixed lightness, keeping its hue and a little of its saturation (lights stay near white). */
function lift(hex: string, lightness: number): Color {
  const color = new Color(hex);
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 });
  return color.setHSL(hsl.h, Math.min(hsl.s, 0.35), lightness);
}

/** The palette's tokens resolved at `element`, read again when the scheme or theme changes; null before mount. */
function useScenePalette(element: RefObject<HTMLElement | null>): Scene3DPalette | null {
  const [palette, setPalette] = useState<Scene3DPalette | null>(null);
  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return undefined;
    const read = (): void => {
      setPalette(flattenPalette(readTokenColors(target, SCENE_PALETTE)));
    };
    read();
    return watchColorScheme(read, target.ownerDocument);
  }, [element]);
  return palette;
}

/** The brand's lights: a soft sky and ground, a key light from the front above and a fill from behind. */
function Lights({ palette }: { readonly palette: Scene3DPalette }) {
  const colors = useMemo(
    () => ({
      sky: lift(palette.sky, 0.92),
      ground: lift(palette.ground, 0.4),
      key: lift(palette.key, 0.97),
      fill: lift(palette.fill, 0.85),
    }),
    [palette],
  );
  return (
    <>
      <hemisphereLight color={colors.sky} groundColor={colors.ground} intensity={1.4} />
      <directionalLight color={colors.key} intensity={1.8} position={[4, 6, 5]} />
      <directionalLight color={colors.fill} intensity={0.6} position={[-5, 3, -4]} />
    </>
  );
}

/** Asks for a frame when the stage comes back into view or the palette changes. */
function Redraw({ drawing, palette }: { readonly drawing: boolean; readonly palette: Scene3DPalette }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (drawing) invalidate();
  }, [invalidate, drawing, palette]);
  return null;
}

interface BoundaryProps {
  readonly onError: () => void;
  readonly children: ReactNode;
}

/** Catches a canvas that cannot start (no context, a failed renderer) and reports it. */
class CanvasBoundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    this.props.onError();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function Scene3DView({
  label,
  description,
  children,
  view = DEFAULT_VIEW,
  fov = DEFAULT_FOV,
  pan = true,
  autoRotate = false,
  animating = false,
  toolbar = [],
  overlay,
  size = 'md',
  ref,
}: Scene3DProps) {
  const reduced = usePrefersReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const drawing = useDrawing(stage);
  const palette = useScenePalette(stage);
  const [status, setStatus] = useState<'running' | Scene3DFallbackReason>('running');
  const [attempt, setAttempt] = useState(0);
  /** The camera's handle, once the canvas is there (the toolbar and the keys are disabled until then). */
  const [camera, setCamera] = useState<Scene3DHandle | null>(null);
  const keysId = useId();
  const rotating = autoRotate && !reduced;
  // Stable objects: @react-three/fiber replaces its camera when the camera options change, and the rig places the
  // camera itself (the home view), so only the field of view is passed.
  const cameraOptions = useMemo(() => ({ fov }), [fov]);
  // While the context is lost (paused), nothing is drawn; a frame is asked for once it is back (Redraw).
  const live = status === 'running';
  const frameloop = !drawing || !live ? 'never' : animating || rotating ? 'always' : 'demand';

  useImperativeHandle(
    ref,
    (): Scene3DHandle => ({
      resetView: () => camera?.resetView(),
      zoom: (factor) => camera?.zoom(factor),
      orbit: (azimuth, polar) => camera?.orbit(azimuth, polar),
      pan: (x, y) => camera?.pan(x, y),
    }),
    [camera],
  );

  // The context listeners live as long as this canvas; removed before the teardown forces its own loss. Preventing
  // the loss's default is what lets the browser restore the context.
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const onLost = useCallback((event: Event) => {
    event.preventDefault();
    setStatus('lost');
  }, []);
  const onRestored = useCallback(() => {
    setStatus('running');
  }, []);
  useEffect(
    () => () => {
      canvas.current?.removeEventListener('webglcontextlost', onLost);
      canvas.current?.removeEventListener('webglcontextrestored', onRestored);
      canvas.current = null;
    },
    [attempt, onLost, onRestored],
  );

  const glideMs = useCallback(
    () => (reduced || stage.current === null ? 0 : readDurationMs(stage.current, '--cc-duration-slow')),
    [reduced],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const command = sceneKeyCommand(event, pan);
    if (command === null || camera === null) return;
    event.preventDefault();
    command(camera);
  };

  const restart = (): void => {
    setCamera(null);
    setStatus('running');
    setAttempt((count) => count + 1);
  };

  if (status === 'failed' || status === 'unavailable') {
    return (
      <Scene3DLoadingFrame
        size={size}
        groups={toolbar}
        busy={false}
        overlay={<Scene3DFallback reason={status} onRetry={restart} />}
      />
    );
  }

  return (
    <Scene3DFrame
      size={size}
      ref={stage}
      busy={live && camera === null}
      toolbar={
        <Toolbar
          label={t('ui.threeD.scene.toolbar')}
          groups={live ? [sceneViewGroup(camera), ...toolbar] : [sceneViewGroup(null), ...toolbar.map(disabledGroup)]}
        />
      }
      overlay={live ? overlay : <Scene3DFallback reason={status} onRetry={restart} />}
    >
      <ApplicationSurface
        label={label}
        describedBy={keysId}
        onKeyDown={onKeyDown}
        className={cx(styles['surface'], !live && styles['paused'])}
        data-ui="scene-3d-surface"
      >
        <VisuallyHidden id={keysId}>{sceneDescription(description, pan)}</VisuallyHidden>
        {palette === null ? null : (
          <CanvasBoundary
            key={attempt}
            onError={() => {
              setStatus('failed');
            }}
          >
            <Canvas
              frameloop={frameloop}
              dpr={DPR}
              camera={cameraOptions}
              gl={GL_OPTIONS}
              aria-hidden
              onCreated={(state) => {
                canvas.current = state.gl.domElement;
                state.gl.domElement.addEventListener('webglcontextlost', onLost);
                state.gl.domElement.addEventListener('webglcontextrestored', onRestored);
              }}
            >
              <Scene3DPaletteContext value={palette}>
                <color attach="background" args={[palette.background]} />
                <Lights palette={palette} />
                <CameraRig view={view} pan={pan} rotate={rotating} glideMs={glideMs} onHandle={setCamera} />
                <Redraw drawing={drawing && live} palette={palette} />
                {children}
              </Scene3DPaletteContext>
            </Canvas>
          </CanvasBoundary>
        )}
      </ApplicationSurface>
    </Scene3DFrame>
  );
}
