/**
 * AppGridBlock — an app's blocks side by side (the props' JSDoc in ../../types.ts says when to use it): the block's
 * column count on expanded layouts, at most two on medium, one on compact (`data-layout`, never a media query).
 */
import type { ComponentType } from 'react';
import type { AppBlockProps, AppGridBlockProps } from '../../types.ts';
import { useAppRuntime } from '../runtime.ts';
import styles from './AppGridBlock.module.css';

export function AppGridBlock({ block }: AppGridBlockProps) {
  const { registry } = useAppRuntime();
  return (
    <div className={styles['app-grid-block']} data-ui="app-grid-block" data-columns={block.columns}>
      {block.children.map((child) => {
        // The registry is keyed by type, so this entry's component takes exactly this block.
        const Block = registry[child.type].component as ComponentType<AppBlockProps>;
        return (
          <div key={child.id} className={styles['cell']}>
            <Block block={child} />
          </div>
        );
      })}
    </div>
  );
}
