/**
 * The empty stage the 3D components show for the moment their door loads (internal to packages/ui/src/ThreeD): the frame's
 * stage of the same shape, busy, so the page keeps its layout. Kept tiny on purpose: it is what the pages and the
 * apps runtime carry, while everything else of 3D loads on demand.
 */
import { t } from '../../adapters/strings.ts';
import type { Scene3DProps } from '../../types.ts';
import styles from './Scene3D.module.css';

export function Scene3DPending({ size }: { readonly size: NonNullable<Scene3DProps['size']> }) {
  return (
    <div className={styles['frame']} data-ui="scene-3d" data-size={size} aria-busy="true">
      <div className={styles['stage']} data-size={size} role="status" aria-label={t('ui.threeD.scene.loading')} />
    </div>
  );
}
