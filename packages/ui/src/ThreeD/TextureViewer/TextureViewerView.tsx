/**
 * TextureViewer's view (part of the 3D chunk, ../runtime.ts): download → decode → show the texture on a plane in a
 * Scene3D (turn, zoom and Reset view like any 3D view), with its size and format under it. A file that cannot be
 * decoded or drawn is said so in words (an EmptyState), never a blank stage. The texture is released when the file
 * changes or the view unmounts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DoubleSide, type Texture } from 'three';
import { t } from '../../adapters/strings.ts';
import { Button } from '../../Button/Button.tsx';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import type { TextureViewerProps } from '../../types.ts';
import { ModelLoadProgress } from '../ModelLoadProgress/ModelLoadProgress.tsx';
import { formatBytes, formatWhole } from '../lib/format.ts';
import { Scene3DFrame, Scene3DLoadingFrame, Scene3DPlaceholder } from '../Scene3D/Scene3DFrame.tsx';
import { Scene3DView } from '../Scene3D/Scene3DView.tsx';
import { decodeTexture, type DecodedTexture } from './texture.ts';
import styles from './TextureViewer.module.css';

const FOV = 45;
/** The plane is 1 unit tall; this much room around it in the home view. */
const MARGIN = 1.2;
const LARGEST_SIDE = 16_384;

type Stage =
  | { readonly status: 'download' }
  | { readonly status: 'failed' | 'invalid' | 'tooLarge' }
  | { readonly status: 'ready'; readonly decoded: DecodedTexture; readonly bytes: number };

async function loadTexture(
  source: TextureViewerProps['source'],
  format: TextureViewerProps['format'],
  signal: AbortSignal,
): Promise<Stage> {
  let blob: Blob;
  try {
    blob = await source.load(signal);
  } catch {
    return { status: 'failed' };
  }
  try {
    const decoded = decodeTexture(format, new Uint8Array(await blob.arrayBuffer()));
    if (Math.max(decoded.width, decoded.height) > LARGEST_SIDE) {
      decoded.texture.dispose();
      return { status: 'tooLarge' };
    }
    return { status: 'ready', decoded, bytes: blob.size };
  } catch {
    return { status: 'invalid' };
  }
}

function Plane({ texture, aspect }: { readonly texture: Texture; readonly aspect: number }) {
  useEffect(
    () => () => {
      texture.dispose();
    },
    [texture],
  );
  return (
    <mesh>
      <planeGeometry args={[aspect, 1]} />
      <meshBasicMaterial map={texture} side={DoubleSide} transparent toneMapped={false} />
    </mesh>
  );
}

export function TextureViewerView({ label, source, format, size = 'md' }: TextureViewerProps) {
  const [attempt, setAttempt] = useState(0);
  const current = useRef(source);
  useLayoutEffect(() => {
    current.current = source;
  });
  const requestKey = JSON.stringify([source.key, format, attempt]);
  const [result, setResult] = useState<{ readonly key: string; readonly stage: Stage } | null>(null);
  const stage: Stage = result?.key === requestKey ? result.stage : { status: 'download' };

  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    void loadTexture(current.current, format, controller.signal).then((next) => {
      if (live) setResult({ key: requestKey, stage: next });
      else if (next.status === 'ready') next.decoded.texture.dispose();
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [requestKey, format]);

  const ready = stage.status === 'ready' ? stage.decoded : null;
  const aspect = ready === null ? 1 : ready.width / ready.height;
  const view = useMemo(() => {
    const distance = (MARGIN * Math.max(1, aspect / (4 / 3))) / (2 * Math.tan((FOV * Math.PI) / 360));
    return {
      position: [0, 0, distance] as const,
      target: [0, 0, 0] as const,
      minDistance: 0.2,
      maxDistance: distance * 4,
    };
  }, [aspect]);

  if (stage.status === 'download') {
    return <Scene3DLoadingFrame size={size} overlay={<ModelLoadProgress stage="download" />} />;
  }
  if (stage.status !== 'ready') {
    return (
      <Scene3DFrame size={size}>
        <Scene3DPlaceholder>
          <EmptyState
            icon={stage.status === 'failed' ? 'error' : 'image'}
            title={t(`ui.threeD.texture.${stage.status}.title`)}
            description={t(`ui.threeD.texture.${stage.status}.description`)}
            {...(stage.status === 'failed'
              ? {
                  action: (
                    <Button
                      variant="secondary"
                      icon="regenerate"
                      onClick={() => {
                        setAttempt((count) => count + 1);
                      }}
                    >
                      {t('ui.threeD.notice.retry')}
                    </Button>
                  ),
                }
              : {})}
          />
        </Scene3DPlaceholder>
      </Scene3DFrame>
    );
  }
  return (
    <div className={styles['viewer']} data-ui="texture-viewer">
      <Scene3DView label={label} view={view} fov={FOV} size={size}>
        <Plane texture={stage.decoded.texture} aspect={aspect} />
      </Scene3DView>
      <p className={styles['figures']}>
        {t('ui.threeD.texture.figures', {
          width: formatWhole(stage.decoded.width),
          height: formatWhole(stage.decoded.height),
          format: format.toUpperCase(),
          size: formatBytes(stage.bytes),
        })}
      </p>
    </div>
  );
}
