/**
 * The 3D views' frame (internal to packages/ui/src/ThreeD): the toolbar slot, then the stage of a fixed shape with the
 * canvas surface and the overlay in one cell. The doors (Scene3D, ModelViewer) draw it while the engine loads and
 * the views draw it once it is there, so the box never changes size in between.
 */
import type { ReactNode, Ref } from 'react';
import { t } from '../../adapters/strings.ts';
import type { Scene3DProps, ToolbarGroupSpec } from '../../types.ts';
import { Skeleton } from '../../Skeleton/Skeleton.tsx';
import { Toolbar } from '../../Toolbar/Toolbar.tsx';
import { disabledGroup, sceneViewGroup } from './controls.ts';
import styles from './Scene3D.module.css';

export interface Scene3DFrameProps {
  readonly size: NonNullable<Scene3DProps['size']>;
  readonly toolbar?: ReactNode;
  readonly overlay?: ReactNode;
  /** Below the stage (a model's figures). */
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
  /** The stage (the canvas cell), for measuring and visibility. */
  readonly ref?: Ref<HTMLDivElement>;
  /** While the engine or the content loads. */
  readonly busy?: boolean;
}

export function Scene3DFrame({ size, toolbar, overlay, footer, children, ref, busy }: Scene3DFrameProps) {
  return (
    <div className={styles['frame']} data-ui="scene-3d" data-size={size} aria-busy={busy === true ? true : undefined}>
      {toolbar}
      <div ref={ref} className={styles['stage']} data-ui="scene-3d-stage" data-size={size}>
        {children}
        {overlay === undefined || overlay === null ? null : <div className={styles['overlay']}>{overlay}</div>}
      </div>
      {footer}
    </div>
  );
}

/** The stage's content while nothing can be drawn yet (a notice, a fallback). */
export function Scene3DPlaceholder({ children }: { readonly children: ReactNode }) {
  return <div className={styles['placeholder']}>{children}</div>;
}

export interface Scene3DLoadingFrameProps {
  readonly size: NonNullable<Scene3DProps['size']>;
  /** The toolbar groups the view will have, drawn disabled (the View group comes first). */
  readonly groups?: readonly ToolbarGroupSpec[];
  /** Laid over the stage (default: "Loading the 3D view…"). */
  readonly overlay?: ReactNode;
  /** Still loading (default); false for a final state shown in the frame (a fallback, a notice). */
  readonly busy?: boolean;
}

/**
 * The frame with its toolbar disabled: while the engine chunk or the content loads (busy), or around a fallback or
 * a notice, so the view keeps one shape in every state.
 */
export function Scene3DLoadingFrame({ size, groups = [], overlay, busy = true }: Scene3DLoadingFrameProps) {
  return (
    <Scene3DFrame
      size={size}
      busy={busy}
      toolbar={
        <Toolbar label={t('ui.threeD.scene.toolbar')} groups={[sceneViewGroup(null), ...groups.map(disabledGroup)]} />
      }
      overlay={
        overlay ?? (
          <div role="status" aria-label={t('ui.threeD.scene.loading')}>
            <Skeleton shape="block" />
          </div>
        )
      }
    />
  );
}
