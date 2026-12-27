/**
 * AppImageBlock — an app's picture (the props' JSDoc in ../../types.ts says when to use it): a Figure whose source the
 * runtime resolved (AppView's `images`, loaded through the media proxy); its shape while it loads.
 */
import type { AppImageBlockProps } from '../../types.ts';
import { Figure } from '../../Figure/Figure.tsx';
import { useAppRuntime } from '../runtime.ts';

export function AppImageBlock({ block }: AppImageBlockProps) {
  const { image } = useAppRuntime();
  return <Figure src={image(block.src)} alt={block.alt} />;
}
