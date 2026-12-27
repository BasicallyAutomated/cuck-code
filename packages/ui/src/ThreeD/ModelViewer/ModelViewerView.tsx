/**
 * ModelViewer's view (part of the 3D chunk, ../runtime.ts): download → prepare → parse → check → show, then the
 * Scene3D with the model, the Display toggles and the figures. ModelViewer.tsx is its door.
 *
 *  - Download: `source.load` with an AbortSignal (a new key or unmounting stops it); progress over the stage.
 *  - Prepare: src/lib/gltf/prepare.ts makes one self-contained GLB or refuses it (size, format, other files,
 *    compression, triangles, draw calls); parse; then the real figures are checked again (and the texture sizes).
 *    A refusal is ModelNotice, never a half-drawn model.
 *  - Show: framed so the whole model fits (that is the home view Reset view returns to), a floor grid under it,
 *    environment light from a neutral room (RoomEnvironment through PMREM), wireframe on demand.
 *  - Release: the parsed model, the grid and the environment map are disposed when the file changes or the view
 *    unmounts; the renderer and its context go with the Scene3D.
 */
import { useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GridHelper, PMREMGenerator, type Object3D, type Texture } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { inlineGltfResources } from '../../lib/gltf/inline.ts';
import { MODEL_LIMITS, prepareModel, type ModelLimits } from '../../lib/gltf/prepare.ts';
import type { ModelDisplay, ModelNoticeKind, ModelSource, ModelViewerProps } from '../../types.ts';
import { ModelLoadProgress } from '../ModelLoadProgress/ModelLoadProgress.tsx';
import { ModelNotice } from '../ModelNotice/ModelNotice.tsx';
import { ModelStats } from '../ModelStats/ModelStats.tsx';
import { useScene3DPalette } from '../lib/palette.ts';
import { Scene3DFrame, Scene3DLoadingFrame, Scene3DPlaceholder } from '../Scene3D/Scene3DFrame.tsx';
import { Scene3DView } from '../Scene3D/Scene3DView.tsx';
import { DEFAULT_DISPLAY, displayGroup } from './display.ts';
import {
  disposeObject,
  frameModel,
  measureModel,
  parseMesh,
  parseModel,
  setWireframe,
  type ModelFrame,
  type ModelMeasure,
} from './model.ts';
import styles from './ModelViewer.module.css';

const FOV = 45;
const GRID_DIVISIONS = 20;
/** The room's blur for the environment map (three's default for RoomEnvironment). */
const ROOM_SIGMA = 0.04;

type Stage =
  | { readonly status: 'download' }
  | { readonly status: 'prepare' }
  | { readonly status: 'notice'; readonly kind: ModelNoticeKind }
  | { readonly status: 'ready'; readonly model: Object3D; readonly stats: ModelMeasure; readonly frame: ModelFrame };

const DOWNLOAD: Stage = { status: 'download' };

/** Which limit the parsed model goes over, if any. */
function overLimits(stats: ModelMeasure, limits: ModelLimits): ModelNoticeKind | null {
  if (stats.triangles > limits.maxTriangles || stats.drawCalls > limits.maxDrawCalls) return 'tooComplex';
  if (stats.largestTexture > limits.maxTextureSize) return 'textures';
  return null;
}

/** Download, prepare, parse and check one file; `onStage` hears "prepare" once the bytes are in. */
async function loadModel(
  source: ModelSource,
  signal: AbortSignal,
  limits: ModelLimits,
  onStage: (stage: Stage) => void,
): Promise<Stage> {
  let blob: Blob;
  try {
    blob = await source.load(signal);
  } catch {
    return { status: 'notice', kind: 'failed' };
  }
  if (blob.size > limits.maxBytes) return { status: 'notice', kind: 'tooLarge' };
  onStage({ status: 'prepare' });
  const format = source.format ?? 'glb';
  let model: Object3D;
  try {
    let bytes = new Uint8Array(await blob.arrayBuffer());
    if (format === 'obj' || format === 'stl' || format === 'ply') {
      model = parseMesh(format, bytes);
    } else {
      // A .gltf's other files (its buffers and pictures) come in through the source, relative to the file.
      const related = source.loadRelated;
      if (related !== undefined) bytes = await inlineGltfResources(bytes, (uri) => related(uri, signal));
      const prepared = prepareModel(bytes, limits);
      if (!prepared.ok) return { status: 'notice', kind: prepared.refusal };
      model = await parseModel(prepared.glb);
    }
  } catch {
    return { status: 'notice', kind: 'invalid' };
  }
  const stats = measureModel(model, blob.size);
  const over = overLimits(stats, limits);
  if (over !== null) {
    disposeObject(model);
    return { status: 'notice', kind: over };
  }
  return { status: 'ready', model, stats, frame: frameModel(model, FOV) };
}

/** The model, its floor grid and the environment light, inside the Scene3D. */
function ModelContent({
  model,
  frame,
  display,
}: {
  readonly model: Object3D;
  readonly frame: ModelFrame;
  readonly display: ModelDisplay;
}) {
  const palette = useScene3DPalette();
  const get = useThree((state) => state.get);

  // The model is this content's to release (it is never handed to @react-three/fiber to own).
  useEffect(
    () => () => {
      disposeObject(model);
    },
    [model],
  );

  useEffect(() => {
    setWireframe(model, display.wireframe);
    get().invalidate();
  }, [model, display.wireframe, get]);

  const grid = useMemo(() => {
    const helper = new GridHelper(frame.gridSize, GRID_DIVISIONS, palette.grid, palette.gridMinor);
    // The grid shows the token colours as they are (no tone mapping), like the page's own hairlines.
    for (const material of [helper.material].flat()) material.toneMapped = false;
    helper.position.set(...frame.floor);
    return helper;
  }, [frame, palette.grid, palette.gridMinor]);
  useEffect(
    () => () => {
      grid.dispose();
    },
    [grid],
  );

  // The environment map is made once, the first time it is turned on, and released with the content.
  const environment = useRef<Texture | null>(null);
  useEffect(
    () => () => {
      environment.current?.dispose();
      environment.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    const { gl, scene, invalidate } = get();
    if (display.environment && environment.current === null) {
      const generator = new PMREMGenerator(gl);
      const room = new RoomEnvironment();
      environment.current = generator.fromScene(room, ROOM_SIGMA).texture;
      room.dispose();
      generator.dispose();
    }
    scene.environment = display.environment ? environment.current : null;
    invalidate();
    return () => {
      scene.environment = null;
    };
  }, [display.environment, get]);

  return (
    <>
      <primitive object={model} dispose={null} />
      {display.grid ? <primitive object={grid} dispose={null} /> : null}
    </>
  );
}

export function ModelViewerView({
  label,
  description,
  source,
  limits: partialLimits,
  defaultDisplay,
  showStats = true,
  size = 'md',
}: ModelViewerProps) {
  // The limits' numbers, not the object's identity (a caller's literal is new on every render).
  const limitsKey = JSON.stringify(partialLimits ?? {});
  const limits = useMemo<ModelLimits>(
    () => ({ ...MODEL_LIMITS, ...(JSON.parse(limitsKey) as Partial<ModelLimits>) }),
    [limitsKey],
  );
  const [display, setDisplay] = useState<ModelDisplay>(() => ({ ...DEFAULT_DISPLAY, ...defaultDisplay }));
  const [attempt, setAttempt] = useState(0);
  const current = useRef(source);
  useLayoutEffect(() => {
    current.current = source;
  });

  // Each load's stages are kept under its key, so a new file (or Try again) starts at "download" by itself.
  const requestKey = JSON.stringify([source.key, attempt, limitsKey]);
  const [result, setResult] = useState<{ readonly key: string; readonly stage: Stage } | null>(null);
  const stage: Stage = result?.key === requestKey ? result.stage : DOWNLOAD;

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const show = (next: Stage): void => {
      if (live) setResult({ key: requestKey, stage: next });
    };
    void loadModel(current.current, controller.signal, limits, show).then((next) => {
      if (live) show(next);
      else if (next.status === 'ready') disposeObject(next.model);
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [requestKey, limits]);

  if (stage.status === 'notice') {
    return (
      <Scene3DFrame size={size}>
        <Scene3DPlaceholder>
          <ModelNotice
            kind={stage.kind}
            limits={limits}
            onRetry={() => {
              setAttempt((count) => count + 1);
            }}
          />
        </Scene3DPlaceholder>
      </Scene3DFrame>
    );
  }
  if (stage.status !== 'ready') {
    return (
      <Scene3DLoadingFrame
        size={size}
        groups={[displayGroup(display, null)]}
        overlay={<ModelLoadProgress stage={stage.status} />}
      />
    );
  }
  return (
    <div className={styles['viewer']} data-ui="model-viewer">
      <Scene3DView
        label={label}
        {...(description === undefined ? {} : { description })}
        view={stage.frame.view}
        fov={FOV}
        toolbar={[displayGroup(display, setDisplay)]}
        size={size}
      >
        <ModelContent model={stage.model} frame={stage.frame} display={display} />
      </Scene3DView>
      {showStats ? <ModelStats stats={stage.stats} /> : null}
    </div>
  );
}
